package com.outil.memoire

import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.util.Locale

val C_BG = Color.parseColor("#0B1220")
val C_CARD = Color.parseColor("#141E33")
val C_BORDER = Color.parseColor("#22304A")
val C_ACCENT = Color.parseColor("#3B82F6")
val C_TEXT = Color.parseColor("#E6EDF7")
val C_MUTED = Color.parseColor("#93A4BF")
val C_OK = Color.parseColor("#22C55E")
val C_WARN = Color.parseColor("#F59E0B")
val C_BAD = Color.parseColor("#EF4444")

fun Context.dp(v: Number): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

fun Context.rounded(color: Int, stroke: Int = 0, radius: Number = 14): GradientDrawable =
    GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(radius).toFloat()
        if (stroke != 0) setStroke(dp(1), stroke)
    }

fun Context.txt(value: String, size: Float = 14f, color: Int = C_TEXT, bold: Boolean = false, mono: Boolean = false): TextView =
    TextView(this).apply {
        text = value
        textSize = size
        setTextColor(color)
        typeface = when {
            mono -> Typeface.MONOSPACE
            bold -> Typeface.DEFAULT_BOLD
            else -> Typeface.DEFAULT
        }
    }

fun Context.column(): LinearLayout = LinearLayout(this).apply {
    orientation = LinearLayout.VERTICAL
}

fun Context.card(title: String, content: View): LinearLayout {
    val box = column()
    box.background = rounded(C_CARD, C_BORDER)
    box.setPadding(dp(14), dp(12), dp(14), dp(12))
    box.layoutParams = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT
    ).apply { bottomMargin = dp(10) }
    if (title.isNotEmpty()) {
        box.addView(txt(title.uppercase(Locale.FRANCE), 11f, C_ACCENT, bold = true).apply {
            letterSpacing = 0.08f
            setPadding(0, 0, 0, dp(6))
        })
    }
    box.addView(content)
    return box
}

fun Context.kv(label: String, value: String, color: Int = C_TEXT): LinearLayout {
    val row = LinearLayout(this)
    row.orientation = LinearLayout.HORIZONTAL
    row.setPadding(0, dp(5), 0, dp(5))

    val left = txt(label, 13f, C_MUTED)
    left.layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)

    val right = txt(value, 13f, color, mono = true)
    right.gravity = Gravity.END
    right.layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.3f)

    row.addView(left)
    row.addView(right)
    return row
}

fun Context.action(label: String, onClick: () -> Unit): Button =
    Button(this).apply {
        text = label
        isAllCaps = false
        textSize = 13f
        setTextColor(Color.WHITE)
        background = rounded(C_ACCENT, radius = 10)
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            dp(44)
        ).apply {
            topMargin = dp(8)
            bottomMargin = dp(2)
        }
        setOnClickListener { onClick() }
    }

fun Context.scroll(content: View): ScrollView =
    ScrollView(this).apply {
        isFillViewport = true
        setBackgroundColor(C_BG)
        addView(
            content,
            android.widget.FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(16) }
        )
    }

fun fmtBytes(bytes: Long): String {
    val units = arrayOf("o", "Ko", "Mo", "Go", "To")
    var value = bytes.toDouble()
    var index = 0
    while (value >= 1024.0 && index < units.size - 1) {
        value /= 1024.0
        index++
    }
    return String.format(Locale.FRANCE, if (index == 0) "%.0f %s" else "%.1f %s", value, units[index])
}

fun fmtDuration(millis: Long): String {
    val seconds = millis / 1000
    return String.format(
        Locale.FRANCE,
        "%dj %dh %dmin %ds",
        seconds / 86400,
        (seconds % 86400) / 3600,
        (seconds % 3600) / 60,
        seconds % 60
    )
}

fun Activity.inBackground(work: () -> String, done: (String) -> Unit) {
    Thread {
        val result = try {
            work()
        } catch (e: Exception) {
            "Échec : " + (e.message ?: e.javaClass.simpleName)
        }
        runOnUiThread { done(result) }
    }.start()
}
