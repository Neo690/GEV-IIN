package com.outil.memoire

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class Sample(
    val ts: Long,
    val ram: Double,
    val latency: Long,
    val down: Double
)

/**
 * Historique local des mesures. Sauvegarde en JSON dans les SharedPreferences,
 * limité aux 500 derniers relevés (assez large pour absorber un import venant de l'outil PC).
 * Les mesures proches (90 s) sont fusionnées dans le même relevé pour garder une courbe lisible.
 */
object History {

    private const val PREFS = "outil-memoire"
    private const val KEY = "releves"
    private const val MAX = 500
    private const val MERGE_WINDOW_MS = 90_000L

    fun load(context: Context): List<Sample> {
        val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)
            ?: return emptyList()
        val samples = ArrayList<Sample>()
        try {
            val array = JSONArray(raw)
            for (index in 0 until array.length()) {
                val item = array.getJSONObject(index)
                samples.add(
                    Sample(
                        item.optLong("t"),
                        item.optDouble("ram", 0.0),
                        item.optLong("lat"),
                        item.optDouble("down", 0.0)
                    )
                )
            }
        } catch (e: Exception) {
            // historique illisible : on repart d'une liste vide
        }
        return samples
    }

    private fun save(context: Context, samples: List<Sample>) {
        val array = JSONArray()
        samples.forEach { sample ->
            val item = JSONObject()
            item.put("t", sample.ts)
            item.put("ram", sample.ram)
            item.put("lat", sample.latency)
            item.put("down", sample.down)
            array.put(item)
        }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY, array.toString())
            .apply()
        WidgetProvider.update(context)
    }

    private fun merge(context: Context, transform: (Sample) -> Sample) {
        val samples = load(context).toMutableList()
        val now = System.currentTimeMillis()
        val last = samples.lastOrNull()
        if (last != null && now - last.ts < MERGE_WINDOW_MS) {
            samples[samples.size - 1] = transform(last).copy(ts = now)
        } else {
            samples.add(transform(Sample(now, 0.0, 0L, 0.0)))
        }
        while (samples.size > MAX) {
            samples.removeAt(0)
        }
        save(context, samples)
    }

    fun addRam(context: Context, percent: Double) {
        merge(context) { it.copy(ram = percent) }
    }

    fun addLatency(context: Context, millis: Long) {
        merge(context) { it.copy(latency = millis) }
    }

    fun addDown(context: Context, mbps: Double) {
        merge(context) { it.copy(down = mbps) }
    }

    fun clear(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY).apply()
    }

    fun csv(context: Context): String {
        val format = SimpleDateFormat("dd/MM/yyyy HH:mm:ss", Locale.FRANCE)
        val builder = StringBuilder("date;ram_percent;latence_ms;debit_mbps\n")
        load(context).forEach { sample ->
            builder.append(format.format(Date(sample.ts))).append(';')
            builder.append(if (sample.ram > 0.0) String.format(Locale.US, "%.1f", sample.ram) else "").append(';')
            builder.append(if (sample.latency > 0L) sample.latency.toString() else "").append(';')
            builder.append(if (sample.down > 0.0) String.format(Locale.US, "%.2f", sample.down) else "").append('\n')
        }
        return builder.toString()
    }

    /**
     * Format partagé avec l'outil PC : en-tête à 5 colonnes, séparateur ';'.
     * date;source;ram_percent;latence_ms;debit_mbps
     */
    fun csvShared(context: Context): String {
        val format = SimpleDateFormat("dd/MM/yyyy HH:mm:ss", Locale.FRANCE)
        val builder = StringBuilder("date;source;ram_percent;latence_ms;debit_mbps\n")
        load(context).forEach { sample ->
            builder.append(format.format(Date(sample.ts))).append(";android;")
            builder.append(if (sample.ram > 0.0) String.format(Locale.US, "%.1f", sample.ram) else "").append(';')
            builder.append(if (sample.latency > 0L) sample.latency.toString() else "").append(';')
            builder.append(if (sample.down > 0.0) String.format(Locale.US, "%.2f", sample.down) else "").append('\n')
        }
        return builder.toString()
    }

    /**
     * Fusionne un CSV exporté par l'outil PC (5 colonnes) ou par cette application (4 colonnes).
     * Un relevé déjà présent (même date) n'est pas ajouté deux fois.
     * Renvoie le nombre de relevés réellement ajoutés.
     */
    fun importCsv(context: Context, text: String): Int {
        if (text.isBlank()) return 0
        val format = SimpleDateFormat("dd/MM/yyyy HH:mm:ss", Locale.FRANCE).apply { isLenient = false }
        val merged = load(context).associateBy { it.ts }.toMutableMap()
        var added = 0

        text.removePrefix("\uFEFF").lines().forEach { raw ->
            val line = raw.trim()
            if (line.isEmpty()) return@forEach
            val cells = line.split(';')
            if (cells.size < 4) return@forEach
            if (cells[0].trim().equals("date", ignoreCase = true)) return@forEach
            val date = try {
                format.parse(cells[0].trim())
            } catch (e: Exception) {
                null
            } ?: return@forEach

            val offset = if (cells.size >= 5) 1 else 0
            val ram = cells[offset + 1].trim().replace(',', '.').toDoubleOrNull() ?: 0.0
            val latency = cells[offset + 2].trim().toLongOrNull() ?: 0L
            val down = cells[offset + 3].trim().replace(',', '.').toDoubleOrNull() ?: 0.0

            val stamp = date.time
            if (merged.containsKey(stamp)) return@forEach
            merged[stamp] = Sample(stamp, ram, latency, down)
            added++
        }

        if (added == 0) return 0
        val samples = merged.values.sortedBy { it.ts }.toMutableList()
        while (samples.size > MAX) {
            samples.removeAt(0)
        }
        save(context, samples)
        return added
    }
}
