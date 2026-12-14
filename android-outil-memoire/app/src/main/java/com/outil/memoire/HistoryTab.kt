package com.outil.memoire

import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.LinearLayout
import android.widget.Toast
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Résultat du dernier import CSV, affiché en haut de l'onglet Historique. */
var lastImportMessage: String = ""

fun MainActivity.historyTab(): View {
    val col = column()
    val samples = History.load(this)

    if (lastImportMessage.isNotEmpty()) {
        col.addView(card("Import", txt(lastImportMessage, 12f, C_MUTED)))
    }

    if (samples.isEmpty()) {
        col.addView(card("Historique", column().apply {
            addView(txt(
                "Aucun relevé pour le moment. Les valeurs sont enregistrées automatiquement quand vous ouvrez l'onglet Mémoire et quand vous lancez les tests réseau.",
                12f,
                C_MUTED
            ))
        }))
    } else {
        col.addView(metricCard(
            "Mémoire utilisée",
            samples.mapNotNull { if (it.ram > 0.0) it.ram.toFloat() else null },
            C_ACCENT,
            " %",
            "%.1f"
        ))
        col.addView(metricCard(
            "Latence TCP",
            samples.mapNotNull { if (it.latency > 0L) it.latency.toFloat() else null },
            C_WARN,
            " ms",
            "%.0f"
        ))
        col.addView(metricCard(
            "Débit descendant",
            samples.mapNotNull { if (it.down > 0.0) it.down.toFloat() else null },
            C_OK,
            " Mb/s",
            "%.1f"
        ))

        val lastFormat = SimpleDateFormat("dd/MM/yyyy HH:mm", Locale.FRANCE)
        val last = samples.last()
        col.addView(card("Inventaire", column().apply {
            addView(kv("Relevés", samples.size.toString()))
            addView(kv("Dernier", lastFormat.format(Date(last.ts))))
            addView(kv("Depuis", lastFormat.format(Date(samples.first().ts))))
        }))
    }

    val feedback = txt("", 12f, C_MUTED)
    col.addView(action("Partager l'historique (CSV)") {
        val csv = History.csv(this)
        if (csv.lines().size <= 1) {
            Toast.makeText(this, "Historique vide", Toast.LENGTH_SHORT).show()
        } else {
            val intent = Intent(Intent.ACTION_SEND)
            intent.type = "text/csv"
            intent.putExtra(Intent.EXTRA_SUBJECT, "Historique Outil Mémoire & Réseau")
            intent.putExtra(Intent.EXTRA_TEXT, csv)
            startActivity(Intent.createChooser(intent, "Partager l'historique"))
            feedback.setTextColor(C_OK)
            feedback.text = "CSV prêt : ${csv.lines().size - 1} relevé(s)"
        }
    })
    col.addView(action("Exporter au format partagé (CSV)") {
        val csv = History.csvShared(this)
        if (csv.lines().size <= 1) {
            Toast.makeText(this, "Historique vide", Toast.LENGTH_SHORT).show()
        } else {
            val intent = Intent(Intent.ACTION_SEND)
            intent.type = "text/csv"
            intent.putExtra(Intent.EXTRA_SUBJECT, "Relevés Outil Mémoire & Réseau")
            intent.putExtra(Intent.EXTRA_TEXT, csv)
            startActivity(Intent.createChooser(intent, "Exporter les relevés"))
            feedback.setTextColor(C_OK)
            feedback.text = "${csv.lines().size - 1} relevé(s) exporté(s), format identique à l'outil PC"
        }
    })
    col.addView(action("Importer un CSV") {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "text/*"
        }
        startActivityForResult(intent, MainActivity.REQUEST_IMPORT_CSV)
    })
    col.addView(action("Effacer l'historique") {
        History.clear(this)
        lastImportMessage = ""
        Toast.makeText(this, "Historique effacé", Toast.LENGTH_SHORT).show()
        refresh()
    })
    col.addView(feedback)
    col.addView(action("Actualiser") { refresh() })

    return scroll(col)
}

private fun MainActivity.metricCard(
    title: String,
    values: List<Float>,
    color: Int,
    unit: String,
    decimals: String
): View {
    val chart = LineChart(this).apply {
        this.values = values
        this.color = color
        this.unit = unit
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(132)
        )
    }

    val body = column()
    body.addView(chart)
    if (values.isEmpty()) {
        body.addView(kv("Valeurs", "aucune"))
    } else {
        body.addView(kv(
            "Dernière",
            String.format(Locale.FRANCE, decimals, values.last()) + unit,
            color
        ))
        body.addView(kv("Moyenne", String.format(Locale.FRANCE, decimals, values.average()) + unit))
        body.addView(kv("Minimum", String.format(Locale.FRANCE, decimals, values.minOrNull() ?: 0f) + unit))
        body.addView(kv("Maximum", String.format(Locale.FRANCE, decimals, values.maxOrNull() ?: 0f) + unit))
        body.addView(kv("Points", values.size.toString()))
    }
    return card(title, body)
}
