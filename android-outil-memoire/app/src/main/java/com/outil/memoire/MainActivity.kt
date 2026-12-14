package com.outil.memoire

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout

class MainActivity : Activity() {

    private lateinit var content: FrameLayout
    private lateinit var tabs: List<Button>
    private val names = listOf("Mémoire", "Réseau", "Scan", "Système", "Diag", "Historique")
    private var current = 0

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        window.statusBarColor = C_BG
        window.navigationBarColor = C_BG

        val root = LinearLayout(this)
        root.orientation = LinearLayout.VERTICAL
        root.setBackgroundColor(C_BG)
        root.setPadding(dp(12), dp(10), dp(12), 0)

        root.addView(txt("Outil Mémoire & Réseau", 21f, C_TEXT, bold = true))
        root.addView(txt("Mémoire · réseau/IP · scan · système · diagnostic", 12f, C_MUTED).apply {
            setPadding(0, dp(2), 0, dp(10))
        })

        val bar = LinearLayout(this)
        bar.orientation = LinearLayout.HORIZONTAL
        tabs = names.mapIndexed { index, name ->
            Button(this).apply {
                text = name
                isAllCaps = false
                textSize = 9f
                minimumWidth = 0
                minWidth = 0
                setPadding(0, 0, 0, 0)
                setTextColor(C_TEXT)
                background = rounded(C_CARD, C_BORDER, 10)
                val params = LinearLayout.LayoutParams(0, dp(36), 1f)
                params.setMargins(dp(2), 0, dp(2), dp(10))
                layoutParams = params
                setOnClickListener { show(index) }
            }
        }
        tabs.forEach { bar.addView(it) }
        root.addView(bar)

        content = FrameLayout(this)
        root.addView(content, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        setContentView(root)
        show(0)
    }

    fun show(index: Int) {
        current = index
        tabs.forEachIndexed { position, button ->
            val background = button.background as GradientDrawable
            val selected = position == index
            background.setColor(if (selected) C_ACCENT else C_CARD)
            background.setStroke(dp(1), if (selected) C_ACCENT else C_BORDER)
            button.setTextColor(if (selected) Color.WHITE else C_TEXT)
        }

        val view = when (index) {
            0 -> memoryTab()
            1 -> networkTab()
            2 -> scanTab()
            3 -> systemTab()
            4 -> diagnosticTab()
            else -> historyTab()
        }
        content.removeAllViews()
        content.addView(
            view,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
    }

    fun refresh() = show(current)

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQUEST_IMPORT_CSV) return
        val uri = data?.data
        if (resultCode != RESULT_OK || uri == null) return

        Thread {
            val text = try {
                contentResolver.openInputStream(uri)?.bufferedReader()?.use { reader -> reader.readText() } ?: ""
            } catch (e: Exception) {
                ""
            }
            val added = if (text.isBlank()) 0 else History.importCsv(this, text)
            runOnUiThread {
                lastImportMessage = if (added > 0) {
                    "$added relevé(s) importé(s) depuis le fichier"
                } else {
                    "Aucun relevé reconnu dans ce fichier"
                }
                refresh()
            }
        }.start()
    }

    companion object {
        const val REQUEST_IMPORT_CSV = 4101
    }
}
