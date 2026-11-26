package com.outil.memoire

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.view.View

/**
 * Courbe minimale sans dépendance externe : grille, aire colorée, min/max.
 */
class LineChart(context: Context) : View(context) {

    var values: List<Float> = emptyList()
    var color: Int = C_ACCENT
    var unit: String = ""

    private val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = context.dp(2).toFloat()
        strokeJoin = Paint.Join.ROUND
        strokeCap = Paint.Cap.ROUND
    }

    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }

    private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = context.dp(1).toFloat()
        color = C_BORDER
    }

    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = context.dp(9).toFloat()
        color = C_MUTED
    }

    override fun onMeasure(widthSpec: Int, heightSpec: Int) {
        val width = resolveSize(suggestedMinimumWidth, widthSpec)
        setMeasuredDimension(if (width > 0) width else context.dp(200), context.dp(132))
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)

        val padLeft = context.dp(36).toFloat()
        val padRight = context.dp(8).toFloat()
        val padTop = context.dp(12).toFloat()
        val padBottom = context.dp(12).toFloat()
        val usableWidth = width - padLeft - padRight
        val usableHeight = height - padTop - padBottom
        if (usableWidth <= 0f || usableHeight <= 0f) return

        for (index in 0..2) {
            val y = padTop + usableHeight * index / 2f
            canvas.drawLine(padLeft, y, padLeft + usableWidth, y, gridPaint)
        }

        if (values.isEmpty()) {
            canvas.drawText("aucune donnée", padLeft + context.dp(4), padTop + usableHeight / 2, textPaint)
            return
        }

        var minimum = values.minOrNull() ?: 0f
        var maximum = values.maxOrNull() ?: 0f
        if (maximum - minimum < 0.001f) {
            maximum += 1f
            minimum -= 1f
        }

        canvas.drawText(format(maximum) + unit, context.dp(2).toFloat(), padTop + context.dp(4), textPaint)
        canvas.drawText(format(minimum) + unit, context.dp(2).toFloat(), padTop + usableHeight, textPaint)

        val step = if (values.size == 1) 0f else usableWidth / (values.size - 1)
        val curve = Path()
        val area = Path()

        values.forEachIndexed { index, value ->
            val x = padLeft + index * step
            val ratio = (value - minimum) / (maximum - minimum)
            val y = padTop + usableHeight - ratio * usableHeight
            if (index == 0) {
                curve.moveTo(x, y)
                area.moveTo(x, padTop + usableHeight)
                area.lineTo(x, y)
            } else {
                curve.lineTo(x, y)
                area.lineTo(x, y)
            }
        }
        area.lineTo(padLeft + (values.size - 1) * step, padTop + usableHeight)
        area.close()

        fillPaint.color = Color.argb(46, Color.red(color), Color.green(color), Color.blue(color))
        canvas.drawPath(area, fillPaint)

        linePaint.color = color
        canvas.drawPath(curve, linePaint)

        val lastRatio = (values.last() - minimum) / (maximum - minimum)
        val lastY = padTop + usableHeight - lastRatio * usableHeight
        fillPaint.color = color
        canvas.drawCircle(padLeft + (values.size - 1) * step, lastY, context.dp(3).toFloat(), fillPaint)
    }

    private fun format(value: Float): String =
        if (value >= 100f) "%.0f".format(value) else "%.1f".format(value)
}
