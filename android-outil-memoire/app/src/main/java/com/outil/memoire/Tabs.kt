package com.outil.memoire

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiInfo
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ProgressBar
import java.io.File
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL
import java.util.Locale

fun Activity.memoryInfo(): ActivityManager.MemoryInfo {
    val manager = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    val info = ActivityManager.MemoryInfo()
    manager.getMemoryInfo(info)
    return info
}

private fun fileSize(file: File): Long =
    if (!file.exists()) 0L
    else if (file.isDirectory) (file.listFiles()?.sumOf { fileSize(it) } ?: 0L)
    else file.length()

private fun wipe(dir: File) {
    dir.listFiles()?.forEach { child ->
        if (child.isDirectory) wipe(child)
        child.delete()
    }
}

fun tcpLatencySamples(host: String, port: Int, tries: Int): List<Long> {
    val samples = ArrayList<Long>()
    repeat(tries) {
        val start = System.nanoTime()
        try {
            Socket().use { socket -> socket.connect(InetSocketAddress(host, port), 3000) }
            samples.add((System.nanoTime() - start) / 1_000_000)
        } catch (e: Exception) {
            // tentative ignorée : les suivantes décident
        }
    }
    return samples
}

fun tcpLatency(host: String, port: Int, tries: Int): String {
    val samples = tcpLatencySamples(host, port, tries)
    return tcpLatencyText(samples, tries)
}

fun tcpLatencyText(samples: List<Long>, tries: Int): String {
    if (samples.isEmpty()) return "injoignable"
    val min = samples.minOrNull() ?: 0L
    val max = samples.maxOrNull() ?: 0L
    return "min $min ms · moy ${samples.average().toInt()} ms · max $max ms (${samples.size}/$tries)"
}

fun dnsTest(): String {
    val start = System.nanoTime()
    val addresses = InetAddress.getAllByName("www.cloudflare.com")
    val millis = (System.nanoTime() - start) / 1_000_000
    return "$millis ms → " + addresses.joinToString(", ") { it.hostAddress ?: "?" }
}

fun downloadMbps(): Double {
    val connection = URL("https://speed.cloudflare.com/__down?bytes=5000000").openConnection() as HttpURLConnection
    connection.connectTimeout = 5000
    connection.readTimeout = 20000
    connection.setRequestProperty("User-Agent", "OutilMemoire-Reseau/1.0")

    var total = 0L
    val start = System.nanoTime()
    try {
        connection.inputStream.use { input ->
            val buffer = ByteArray(64 * 1024)
            var read = input.read(buffer)
            while (read > 0) {
                total += read
                read = input.read(buffer)
            }
        }
    } finally {
        connection.disconnect()
    }

    val seconds = (System.nanoTime() - start) / 1_000_000_000.0
    if (seconds <= 0.0 || total <= 0L) return 0.0
    return total * 8.0 / seconds / 1_000_000.0
}

fun MainActivity.memoryTab(): View {
    val col = column()

    val info = memoryInfo()
    val used = info.totalMem - info.availMem
    val percent = if (info.totalMem > 0) used * 100.0 / info.totalMem else 0.0
    History.addRam(this, percent)
    val tone = when {
        percent >= 90.0 -> C_BAD
        percent >= 75.0 -> C_WARN
        else -> C_OK
    }

    val gauge = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal)
    gauge.max = 1000
    gauge.progress = (percent * 10).toInt()
    gauge.progressTintList = android.content.res.ColorStateList.valueOf(tone)
    gauge.backgroundTintList = android.content.res.ColorStateList.valueOf(C_BORDER)
    gauge.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(10)).apply {
        topMargin = dp(8)
        bottomMargin = dp(8)
    }

    val ram = column()
    ram.addView(gauge)
    ram.addView(kv("Total", fmtBytes(info.totalMem)))
    ram.addView(kv("Utilisée", fmtBytes(used)))
    ram.addView(kv("Disponible", fmtBytes(info.availMem)))
    ram.addView(kv("Occupation", String.format(Locale.FRANCE, "%.1f %%", percent), tone))
    ram.addView(kv("Seuil critique", fmtBytes(info.threshold)))
    ram.addView(kv("État", if (info.lowMemory) "Mémoire basse" else "Normal", if (info.lowMemory) C_BAD else C_OK))
    val lowRam = (getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).isLowRamDevice
    ram.addView(kv("Appareil low-RAM", if (lowRam) "Oui" else "Non"))
    col.addView(card("Mémoire physique", ram))

    val runtime = Runtime.getRuntime()
    val heapUsed = runtime.totalMemory() - runtime.freeMemory()
    val heapPercent = if (runtime.maxMemory() > 0) heapUsed * 100.0 / runtime.maxMemory() else 0.0
    val heap = column()
    heap.addView(kv("Utilisé", fmtBytes(heapUsed)))
    heap.addView(kv("Alloué", fmtBytes(runtime.totalMemory())))
    heap.addView(kv("Maximum", fmtBytes(runtime.maxMemory())))
    heap.addView(kv("Occupation", String.format(Locale.FRANCE, "%.1f %%", heapPercent), if (heapPercent >= 85.0) C_WARN else C_OK))
    heap.addView(kv("Threads", Thread.activeCount().toString()))
    heap.addView(kv("Processeurs", runtime.availableProcessors().toString()))
    col.addView(card("Application (Kotlin/JVM)", heap))

    val feedback = txt("", 12f, C_MUTED).apply { setPadding(0, dp(6), 0, 0) }
    col.addView(card("Libération", column().apply {
        addView(txt(
            "Sans root, Android interdit de vider la RAM des autres applis. On supprime le cache de cette appli, puis on force le ramasse-miettes.",
            12f,
            C_MUTED
        ).apply { setPadding(0, dp(4), 0, 0) })
        addView(action("Optimiser maintenant") {
            val before = fileSize(cacheDir)
            wipe(cacheDir)
            val after = fileSize(cacheDir)
            Runtime.getRuntime().gc()
            System.runFinalization()
            val free = memoryInfo().availMem
            feedback.setTextColor(C_OK)
            feedback.text = "Cache libéré : " + fmtBytes((before - after).coerceAtLeast(0)) +
                " · RAM disponible : " + fmtBytes(free)
        })
        addView(feedback)
    }))

    col.addView(action("Actualiser") { refresh() })
    return scroll(col)
}

fun MainActivity.networkTab(): View {
    val col = column()
    val manager = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    val network = manager.activeNetwork
    val caps = network?.let { manager.getNetworkCapabilities(it) }
    val props = network?.let { manager.getLinkProperties(it) }

    val type = when {
        caps == null -> "Hors ligne"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Mobile"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "VPN"
        else -> "Autre"
    }

    val ipv4 = props?.linkAddresses?.mapNotNull { address ->
        val host = address.address.hostAddress
        if (host != null && !host.contains(':')) "$host/${address.prefixLength}" else null
    }.orEmpty()
    val ipv6 = props?.linkAddresses?.mapNotNull { address ->
        val host = address.address.hostAddress
        if (host != null && host.contains(':')) "$host/${address.prefixLength}" else null
    }.orEmpty()
    val gateway = props?.routes?.firstOrNull { it.isDefaultRoute }?.gateway?.hostAddress ?: "—"
    val dns = props?.dnsServers?.joinToString("\n") { it.hostAddress ?: "?" } ?: "—"
    val validated = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true

    val body = column()
    body.addView(kv("Type", type, if (caps == null) C_BAD else C_OK))
    body.addView(kv("Interface", props?.interfaceName ?: "—"))
    body.addView(kv("IPv4", if (ipv4.isEmpty()) "—" else ipv4.joinToString("\n")))
    body.addView(kv("IPv6", if (ipv6.isEmpty()) "—" else ipv6.joinToString("\n")))
    body.addView(kv("Passerelle", gateway))
    body.addView(kv("DNS", dns))
    body.addView(kv("Internet validé", if (validated) "Oui" else "Non", if (validated) C_OK else C_WARN))
    body.addView(kv("Forfait limité", if (manager.isActiveNetworkMetered) "Oui" else "Non"))
    col.addView(card("Connexion", body))

    val wifiBody = column()
    val wifi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) caps?.transportInfo as? WifiInfo else null
    if (wifi != null) {
        val raw = wifi.ssid?.replace("\"", "") ?: ""
        val ssid = if (raw.isBlank() || raw.startsWith("<")) "masqué (autorisation localisation)" else raw
        val level = WifiManager.calculateSignalLevel(wifi.rssi, 100)
        wifiBody.addView(kv("SSID", ssid))
        wifiBody.addView(kv("Signal", "${wifi.rssi} dBm · $level %"))
        wifiBody.addView(kv("Débit du lien", "${wifi.linkSpeed} Mb/s"))
        wifiBody.addView(kv("Fréquence", "${wifi.frequency} MHz"))
    } else {
        wifiBody.addView(txt("Pas de Wi-Fi actif sur cette connexion.", 12f, C_MUTED))
    }
    col.addView(card("Wi-Fi", wifiBody))

    val status = txt("Choisissez un test.", 12f, C_MUTED)
    val tests = column()
    tests.addView(action("Latence TCP (1.1.1.1:443)") {
        status.setTextColor(C_MUTED)
        status.text = "Mesure en cours…"
        inBackground({
            val samples = tcpLatencySamples("1.1.1.1", 443, 3)
            samples.minOrNull()?.let { best -> History.addLatency(this, best) }
            tcpLatencyText(samples, 3)
        }) { result ->
            status.setTextColor(C_TEXT)
            status.text = "Latence · $result"
        }
    })
    tests.addView(action("Résolution DNS (www.cloudflare.com)") {
        status.setTextColor(C_MUTED)
        status.text = "Résolution en cours…"
        inBackground({ dnsTest() }) { result ->
            status.setTextColor(C_TEXT)
            status.text = "DNS · $result"
        }
    })
    tests.addView(action("Débit descendant (5 Mo)") {
        status.setTextColor(C_MUTED)
        status.text = "Téléchargement en cours…"
        inBackground({
            val mbps = downloadMbps()
            if (mbps > 0.0) History.addDown(this, mbps)
            if (mbps <= 0.0) "mesure impossible" else String.format(Locale.FRANCE, "%.1f Mb/s", mbps)
        }) { result ->
            status.setTextColor(C_TEXT)
            status.text = "Débit · $result"
        }
    })
    tests.addView(txt("Étalon : serveur unique (Cloudflare), 5 Mo téléchargés. Résultat approximatif en Mb/s, utile pour comparer des moments ou des réseaux, pas pour un benchmark fin.", 11f, C_MUTED).apply {
        setPadding(0, dp(2), 0, dp(4))
    })
    tests.addView(status)
    col.addView(card("Tests réseau", tests))

    col.addView(action("Actualiser") { refresh() })
    return scroll(col)
}

fun MainActivity.systemTab(): View {
    val col = column()

    val device = column()
    device.addView(kv("Fabricant", Build.MANUFACTURER))
    device.addView(kv("Modèle", Build.MODEL))
    device.addView(kv("Nom de code", Build.DEVICE))
    device.addView(kv("Android", "${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})"))
    device.addView(kv("Patch sécurité", Build.VERSION.SECURITY_PATCH ?: "—"))
    device.addView(kv("ABI", Build.SUPPORTED_ABIS.joinToString(", ")))
    device.addView(kv("Processeurs", Runtime.getRuntime().availableProcessors().toString()))
    device.addView(kv("Uptime", fmtDuration(SystemClock.elapsedRealtime())))
    col.addView(card("Appareil", device))

    val batteryManager = getSystemService(Context.BATTERY_SERVICE) as BatteryManager
    val level = batteryManager.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
    val batteryIntent = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    val temperature = (batteryIntent?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, -1) ?: -1) / 10.0
    val status = batteryIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
    val plugged = batteryIntent?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0
    val health = batteryIntent?.getIntExtra(BatteryManager.EXTRA_HEALTH, -1) ?: -1

    val battery = column()
    battery.addView(kv("Niveau", "$level %", when {
        level <= 15 -> C_BAD
        level <= 30 -> C_WARN
        else -> C_OK
    }))
    battery.addView(kv("État", when (status) {
        BatteryManager.BATTERY_STATUS_CHARGING -> "En charge"
        BatteryManager.BATTERY_STATUS_FULL -> "Pleine"
        BatteryManager.BATTERY_STATUS_DISCHARGING -> "Décharge"
        BatteryManager.BATTERY_STATUS_NOT_CHARGING -> "Non chargée"
        else -> "Inconnu"
    }))
    battery.addView(kv("Source", when (plugged) {
        BatteryManager.BATTERY_PLUGGED_AC -> "Secteur"
        BatteryManager.BATTERY_PLUGGED_USB -> "USB"
        BatteryManager.BATTERY_PLUGGED_WIRELESS -> "Sans fil"
        else -> "Batterie"
    }))
    battery.addView(kv("Température", String.format(Locale.FRANCE, "%.1f °C", temperature)))
    battery.addView(kv("Santé", when (health) {
        BatteryManager.BATTERY_HEALTH_GOOD -> "Bonne"
        BatteryManager.BATTERY_HEALTH_OVERHEAT -> "Surchauffe"
        BatteryManager.BATTERY_HEALTH_COLD -> "Trop froide"
        BatteryManager.BATTERY_HEALTH_DEAD -> "HS"
        BatteryManager.BATTERY_HEALTH_OVER_VOLTAGE -> "Sur tension"
        else -> "Inconnue"
    }))
    col.addView(card("Batterie", battery))

    val stats = StatFs(Environment.getDataDirectory().absolutePath)
    val totalStorage = stats.totalBytes
    val freeStorage = stats.availableBytes
    val usedStorage = totalStorage - freeStorage
    val storagePercent = if (totalStorage > 0) usedStorage * 100.0 / totalStorage else 0.0
    val storage = column()
    storage.addView(kv("Total", fmtBytes(totalStorage)))
    storage.addView(kv("Utilisé", fmtBytes(usedStorage)))
    storage.addView(kv("Libre", fmtBytes(freeStorage), when {
        storagePercent >= 90.0 -> C_BAD
        storagePercent >= 75.0 -> C_WARN
        else -> C_OK
    }))
    storage.addView(kv("Occupation", String.format(Locale.FRANCE, "%.1f %%", storagePercent)))
    col.addView(card("Stockage interne", storage))

    val metrics = resources.displayMetrics
    val screen = column()
    screen.addView(kv("Résolution", "${metrics.widthPixels} × ${metrics.heightPixels}"))
    screen.addView(kv("Densité", "${metrics.densityDpi} dpi (×${String.format(Locale.FRANCE, "%.2f", metrics.density)})"))
    screen.addView(kv("Orientation", if (resources.configuration.orientation == android.content.res.Configuration.ORIENTATION_LANDSCAPE) "Paysage" else "Portrait"))
    screen.addView(kv("Format", if (resources.configuration.smallestScreenWidthDp >= 600) "Tablette" else "Téléphone"))
    col.addView(card("Écran", screen))

    col.addView(action("Actualiser") { refresh() })
    return scroll(col)
}
