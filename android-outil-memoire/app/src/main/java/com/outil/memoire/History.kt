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
 * limité aux 120 derniers relevés. Les mesures proches (90 s) sont fusionnées
 * dans le même relevé pour garder une courbe lisible.
 */
object History {

    private const val PREFS = "outil-memoire"
    private const val KEY = "releves"
    private const val MAX = 120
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
}
