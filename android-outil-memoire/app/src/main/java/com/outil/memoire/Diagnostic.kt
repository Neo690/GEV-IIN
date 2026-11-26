package com.outil.memoire

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.view.View
import android.widget.Toast
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private class Check(val label: String, val ok: Boolean, val detail: String)

private fun finalizeCheck(label: String, ok: Boolean, detail: String) = Check(label, ok, detail)

fun MainActivity.diagnosticTab(): View {
    val col = column()

    val summary = txt("Analyse en cours…", 12f, C_MUTED)
    val list = column()
    col.addView(card("Contrôles", column().apply {
        addView(summary)
        addView(list)
    }))

    val actions = column()
    col.addView(actions)
    col.addView(action("Relancer le diagnostic") { refresh() })

    Thread {
        val checks = runChecks()
        val report = buildReport(checks)
        runOnUiThread {
            list.removeAllViews()
            checks.forEach { check ->
                val mark = if (check.ok) "✓ " else "✗ "
                list.addView(kv(mark + check.label, check.detail, if (check.ok) C_OK else C_BAD))
            }
            val failures = checks.count { !it.ok }
            summary.text = if (failures == 0) {
                "Tous les contrôles sont bons (${checks.size})"
            } else {
                "$failures anomalie(s) sur ${checks.size}"
            }
            summary.setTextColor(if (failures == 0) C_OK else C_WARN)

            actions.removeAllViews()
            actions.addView(action("Copier le rapport") { copyReport(report) })
            actions.addView(action("Partager le rapport") { shareReport(report) })
        }
    }.start()

    return scroll(col)
}

private fun MainActivity.runChecks(): List<Check> {
    val checks = ArrayList<Check>()

    val memory = memoryInfo()
    val availablePercent = if (memory.totalMem > 0) memory.availMem * 100.0 / memory.totalMem else 0.0
    checks.add(finalizeCheck(
        "Mémoire disponible",
        availablePercent >= 10.0,
        String.format(Locale.FRANCE, "%.0f %% libres (%s)", availablePercent, fmtBytes(memory.availMem))
    ))

    val stats = StatFs(Environment.getDataDirectory().absolutePath)
    checks.add(finalizeCheck(
        "Stockage libre",
        stats.availableBytes > 500L * 1024 * 1024,
        fmtBytes(stats.availableBytes) + " libres"
    ))

    val manager = getSystemService(Context.CONNECTIVITY_SERVICE) as android.net.ConnectivityManager
    val caps = manager.activeNetwork?.let { manager.getNetworkCapabilities(it) }
    val type = when {
        caps == null -> "aucune"
        caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
        caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR) -> "mobile"
        caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet"
        else -> "autre"
    }
    checks.add(finalizeCheck("Connexion réseau", caps != null, type))

    val reachable = try {
        Socket().use { socket -> socket.connect(InetSocketAddress("1.1.1.1", 443), 2500) }
        true
    } catch (e: Exception) {
        false
    }
    checks.add(finalizeCheck("Joignable 1.1.1.1:443", reachable, if (reachable) "TCP établi" else "échec"))

    val dnsStart = System.nanoTime()
    val dnsOk = try {
        InetAddress.getAllByName("www.cloudflare.com")
        true
    } catch (e: Exception) {
        false
    }
    val dnsMillis = (System.nanoTime() - dnsStart) / 1_000_000
    checks.add(finalizeCheck("Résolution DNS", dnsOk, if (dnsOk) "$dnsMillis ms" else "échec"))

    val samples = tcpLatencySamples("1.1.1.1", 443, 3)
    val best = samples.minOrNull()
    checks.add(finalizeCheck(
        "Latence",
        best != null && best <= 150,
        if (best == null) "injoignable" else "$best ms"
    ))

    val batteryManager = getSystemService(Context.BATTERY_SERVICE) as android.os.BatteryManager
    val level = batteryManager.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY)
    val charging = batteryManager.isCharging
    checks.add(finalizeCheck("Batterie", level > 15 || charging, "$level % · " + if (charging) "en charge" else "sur batterie"))

    return checks
}

private fun MainActivity.buildReport(checks: List<Check>): String {
    val builder = StringBuilder()
    builder.appendLine("Rapport Outil Mémoire & Réseau")
    builder.appendLine(SimpleDateFormat("dd/MM/yyyy HH:mm", Locale.FRANCE).format(Date()))
    builder.appendLine("${Build.MANUFACTURER} ${Build.MODEL} · Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
    builder.appendLine("Mémoire : " + fmtBytes(memoryInfo().availMem) + " disponibles")
    builder.appendLine()
    checks.forEach { check ->
        builder.appendLine((if (check.ok) "[OK] " else "[KO] ") + check.label + " : " + check.detail)
    }
    return builder.toString().trim()
}

private fun MainActivity.copyReport(text: String) {
    val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    clipboard.setPrimaryClip(ClipData.newPlainText("Rapport", text))
    Toast.makeText(this, "Rapport copié", Toast.LENGTH_SHORT).show()
}

private fun MainActivity.shareReport(text: String) {
    val intent = Intent(Intent.ACTION_SEND)
    intent.type = "text/plain"
    intent.putExtra(Intent.EXTRA_TEXT, text)
    startActivity(Intent.createChooser(intent, "Partager le rapport"))
}
