package com.outil.memoire

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.Toast
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean

private fun MainActivity.wifiInfo(): WifiInfo? {
    val manager = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    val network = manager.activeNetwork ?: return null
    val caps = manager.getNetworkCapabilities(network) ?: return null
    if (!caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return null
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        caps.transportInfo as? WifiInfo
    } else {
        null
    }
}

private fun MainActivity.formatSsid(raw: String?): String {
    val clean = raw?.replace("\"", "")?.trim()
    return when {
        clean.isNullOrBlank() -> "« non disponible »"
        clean.startsWith("<") -> "masqué (autorisation localisation)"
        else -> clean
    }
}

fun MainActivity.scanTab(): View {
    val col = column()

    val detected = NetworkScanner.localSubnet(this)
    val defaultSubnet = detected ?: "192.168.1.0/24"

    val info = column()
    val wifi = wifiInfo()
    val ssidRaw = wifi?.ssid
    val ssid = formatSsid(ssidRaw)
    val rssi = wifi?.rssi
    val signal = if (rssi != null) "${rssi} dBm" else "—"
    val ipv4 = infoIpv4(this)
    val subnet = detected ?: "non détecté"
    val transport = transportType(this)

    info.addView(kv("Réseau actif", transport))
    info.addView(kv("Wi-Fi", if (wifi != null) "Actif" else "Absent ou non Wi-Fi"))
    info.addView(kv("SSID", ssid, if (ssidRaw != null && !ssidRaw.startsWith("<")) C_TEXT else C_MUTED))
    info.addView(kv("Signal", signal))
    info.addView(kv("Adresse", ipv4))
    info.addView(kv("Sous-réseau", subnet))
    col.addView(card("Réseau utilisé", info))

    val input = EditText(this).apply {
        setText(defaultSubnet)
        setTextColor(C_TEXT)
        textSize = 13f
        typeface = android.graphics.Typeface.MONOSPACE
        background = rounded(C_CARD, C_BORDER)
        setPadding(dp(10), dp(8), dp(10), dp(8))
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { bottomMargin = dp(6) }
    }

    val status = txt(
        if (wifi != null) {
            if (detected != null) "Réseau : $ssid · $ipv4 · sous-réseau $detected"
            else "Réseau : $ssid · $ipv4 · sous-réseau manuel à saisir"
        } else if (transport != "Hors ligne") {
            "Pas de Wi-Fi actif · $ipv4 · sous-réseau manuel à saisir"
        } else {
            "Pas de connexion · sous-réseau manuel à saisir"
        }, 12f, C_MUTED
    ).apply { setPadding(0, dp(4), 0, dp(8)) }

    val progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
        max = 254
        progress = 0
        progressTintList = android.content.res.ColorStateList.valueOf(C_ACCENT)
        backgroundTintList = android.content.res.ColorStateList.valueOf(C_BORDER)
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(8)
        ).apply { bottomMargin = dp(8) }
    }

    val deviceList = column()
    val listTitle = txt("Appareils détectés (0)", 11f, C_ACCENT, bold = true).apply {
        letterSpacing = 0.08f
        setPadding(0, 0, 0, dp(6))
    }
    val listCard = card("", column().apply {
        addView(listTitle)
        addView(deviceList)
    })

    // État affiché unique : la liste réellement rendue.
    val displayedDevices = mutableListOf<Device>()
    // Appareils connus avant le scan, pour repérer les absents.
    var previousDevices = listOf<Device>()
    var scanning = false
    val cancelled = AtomicBoolean(false)

    val absentTitle = txt("Absents depuis ce scan (0)", 11f, C_ACCENT, bold = true).apply {
        letterSpacing = 0.08f
        setPadding(0, 0, 0, dp(6))
    }
    val absentBody = column()
    val absentCard = card("", column().apply {
        addView(absentTitle)
        addView(absentBody)
    })
    absentCard.visibility = View.GONE

    val scanButton = action("Scanner le réseau local") {
        if (scanning) return@action
        val prefix = NetworkScanner.networkPrefix(input.text.toString())
        if (prefix == null) {
            status.setTextColor(C_BAD)
            status.text = "Sous-réseau invalide. Exemple attendu : 192.168.1.0/24"
            return@action
        }
        previousDevices = NetworkScanner.loadDevices(this, prefix)
        scanning = true
        cancelled.set(false)
        displayedDevices.clear()
        deviceList.removeAllViews()
        absentBody.removeAllViews()
        absentCard.visibility = View.GONE
        progress.progress = 0
        status.setTextColor(C_MUTED)
        status.text = "Scan en cours… 0/254"
        listTitle.text = "Appareils détectés (0)"

        inBackground({
            val scanned = NetworkScanner.scan(
                prefix = prefix,
                onProgress = { done, total, found ->
                    runOnUiThread {
                        progress.progress = done
                        progress.max = total
                        status.text = "Scan en cours… $done/$total · $found appareil(s)"
                    }
                },
                onDevice = { device ->
                    runOnUiThread {
                        displayedDevices.add(device)
                    }
                },
                isCancelled = { cancelled.get() }
            )

            val known = NetworkScanner.loadDevices(this, prefix)
            val classified = NetworkScanner.classify(scanned, known)
            NetworkScanner.saveDevices(this, prefix, classified)
            val suffix = if (cancelled.get()) "Annulé" else "Terminé"
            "$suffix · ${classified.size} appareil(s) trouvé(s)"
        }) { textResult ->
            scanning = false
            status.setTextColor(if (textResult.startsWith("Annulé")) C_WARN else C_OK)
            status.text = textResult
            // Affichage final basé sur la mémoire persistée, pas sur le flux intermédiaire.
            runOnUiThread {
                val prefixNow = NetworkScanner.networkPrefix(input.text.toString())
                val stored = if (prefixNow != null) NetworkScanner.loadDevices(this, prefixNow) else emptyList()
                val shown = NetworkScanner.classify(stored, stored)
                displayedDevices.clear()
                deviceList.removeAllViews()
                shown.forEach { device ->
                    displayedDevices.add(device)
                    deviceList.addView(deviceRow(device) { newName ->
                        if (prefixNow != null) NetworkScanner.setCustomName(this, prefixNow, device.ip, newName)
                    })
                }
                listTitle.text = "Appareils détectés (${shown.size})"

                val absent = previousDevices.filter { prior -> shown.none { it.ip == prior.ip } }
                absentBody.removeAllViews()
                if (absent.isEmpty()) {
                    absentCard.visibility = View.GONE
                } else {
                    absentTitle.text = "Absents depuis ce scan (${absent.size})"
                    absent.forEach { prior ->
                        val label = prior.customName.ifEmpty { prior.hostname }
                        absentBody.addView(txt("${prior.ip} · $label", 12f, C_MUTED, mono = true))
                    }
                    absentCard.visibility = View.VISIBLE
                }
            }
        }
    }

    val cancelButton = action("Annuler le scan") {
        cancelled.set(true)
    }

    val copyButton = action("Copier les résultats") {
        if (displayedDevices.isEmpty()) {
            Toast.makeText(this, "Aucun résultat à copier", Toast.LENGTH_SHORT).show()
            return@action
        }
        val builder = StringBuilder()
        builder.appendLine("Scan réseau local — ${input.text.toString().trim()}")
        builder.appendLine()
        displayedDevices.forEach { device ->
            builder.appendLine("${device.ip}  ${device.hostname}")
            builder.appendLine("  Ports : ${if (device.openPorts.isEmpty()) "aucun" else device.openPorts.joinToString(", ")}")
        }
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("Scan réseau", builder.toString()))
        Toast.makeText(this, "${displayedDevices.size} appareil(s) copié(s)", Toast.LENGTH_SHORT).show()
    }

    val csvButton = action("Partager le scan (CSV)") {
        if (displayedDevices.isEmpty()) {
            Toast.makeText(this, "Aucun résultat à partager", Toast.LENGTH_SHORT).show()
            return@action
        }
        val builder = StringBuilder("ip;nom;ports\n")
        displayedDevices.forEach { device ->
            val name = device.customName.ifEmpty { device.hostname }.replace(';', ',').replace('\n', ' ')
            builder.append(device.ip).append(';').append(name).append(';')
            builder.append(device.openPorts.joinToString(" ")).append('\n')
        }
        val intent = Intent(Intent.ACTION_SEND)
        intent.type = "text/csv"
        intent.putExtra(Intent.EXTRA_SUBJECT, "Scan réseau local — ${input.text.toString().trim()}")
        intent.putExtra(Intent.EXTRA_TEXT, builder.toString())
        startActivity(Intent.createChooser(intent, "Partager le scan"))
    }

    val body = column()
    body.addView(txt("Sous-réseau (CIDR /24)", 12f, C_MUTED).apply { setPadding(0, 0, 0, dp(4)) })
    body.addView(input)
    body.addView(status)
    body.addView(progress)
    body.addView(scanButton)
    body.addView(cancelButton)
    body.addView(copyButton)
    body.addView(csvButton)
    body.addView(listCard)
    body.addView(absentCard)
    body.addView(action("Actualiser") { refresh() })

    col.addView(card("Scan réseau local", body))
    return scroll(col)
}

private fun infoIpv4(context: Context): String {
    val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    val network = manager.activeNetwork ?: return "—"
    val props = manager.getLinkProperties(network) ?: return "—"
    val hosts = props.linkAddresses.mapNotNull { address ->
        val host = address.address.hostAddress ?: return@mapNotNull null
        if (host.contains(":")) return@mapNotNull null
        "$host/${address.prefixLength}"
    }
    return if (hosts.isEmpty()) "—" else hosts.first()
}

private fun transportType(context: Context): String {
    val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    val network = manager.activeNetwork ?: return "Hors ligne"
    val caps = manager.getNetworkCapabilities(network) ?: return "Hors ligne"
    return when {
        caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Réseau mobile"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "VPN"
        else -> "Autre"
    }
}

private fun MainActivity.deviceRow(device: Device, onChangeName: (String) -> Unit): View {
    val col = column().apply {
        background = rounded(C_CARD, C_BORDER, 10)
        setPadding(dp(12), dp(10), dp(12), dp(10))
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { bottomMargin = dp(8) }
    }

    val top = row()
    top.addView(txt(device.ip, 14f, C_TEXT, bold = true, mono = true))
    if (device.isNew) {
        top.addView(txt("Nouveau sur le réseau", 11f, C_WARN).apply {
            setPadding(dp(6), 0, 0, 0)
        })
    }
    col.addView(top)

    val nameRow = row()
    val nameLabel = txt("Nom", 12f, C_MUTED)
    nameLabel.layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
    val displayName = device.customName.ifEmpty { device.hostname }
    val nameValue = txt(displayName, 12f, C_TEXT, mono = true)
    nameValue.layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.3f)
    nameRow.addView(nameLabel)
    nameRow.addView(nameValue)
    col.addView(nameRow)

    val editRow = row()
    val nameInput = EditText(this).apply {
        setText(device.customName)
        setTextColor(C_TEXT)
        textSize = 12f
        setPadding(dp(6), dp(2), dp(6), dp(2))
        background = rounded(C_CARD, C_BORDER)
        layoutParams = LinearLayout.LayoutParams(0, dp(34), 1f)
    }
    val saveName = action("Enregistrer le nom") {
        val newName = nameInput.text.toString().trim()
        if (newName.isNotEmpty()) {
            onChangeName(newName)
            nameValue.text = newName
        }
    }
    editRow.addView(nameInput)
    editRow.addView(saveName)
    col.addView(editRow)

    val portsText = if (device.openPorts.isEmpty()) "Aucun port ouvert détecté" else device.openPorts.joinToString(", ")
    col.addView(txt("Ports : $portsText", 12f, if (device.openPorts.isEmpty()) C_MUTED else C_OK, mono = true))
    return col
}

private fun Context.row(): LinearLayout {
    val row = LinearLayout(this)
    row.orientation = LinearLayout.HORIZONTAL
    row.setPadding(0, 0, 0, dp(4))
    return row
}
