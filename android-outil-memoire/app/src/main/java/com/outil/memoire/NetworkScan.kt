package com.outil.memoire

import android.content.Context
import android.net.ConnectivityManager
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

data class Device(
    val ip: String,
    val hostname: String,
    val openPorts: List<Int>,
    val customName: String = "",
    val isNew: Boolean = false
)

object NetworkScanner {

    val COMMON_PORTS = listOf(
        21, 22, 23, 25, 53, 80, 110, 139, 143, 443, 445, 548, 554,
        631, 993, 995, 1433, 1883, 3306, 3389, 5000, 5432, 5900,
        8080, 8443, 8888, 9090, 1900
    )

    /** Ports testés d'abord, uniquement pour savoir si l'hôte est vivant. */
    val DISCOVERY_PORTS = listOf(80, 443, 22, 445, 53, 8080, 62078, 5555)

    /** Sous-réseau /24 de la connexion active, ou null si introuvable. */
    fun localSubnet(context: Context): String? {
        val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = manager.activeNetwork ?: return null
        val props = manager.getLinkProperties(network) ?: return null
        for (address in props.linkAddresses) {
            val host = address.address.hostAddress ?: continue
            if (host.contains(':')) continue
            val prefix = networkPrefix(host)
            if (prefix != null) return "$prefix.0/24"
        }
        return null
    }

    /**
     * Extrait "a.b.c" d'une saisie "a.b.c.0/24", "a.b.c.12" ou "a.b.c".
     * Renvoie null si la saisie n'est pas une adresse IPv4 exploitable.
     */
    fun networkPrefix(input: String): String? {
        val clean = input.trim().substringBefore('/').trim()
        val parts = clean.split('.')
        if (parts.size != 4) return null
        val octets = parts.mapNotNull { part -> part.toIntOrNull() }
        if (octets.size != 4) return null
        if (octets.any { it < 0 || it > 255 }) return null
        if (octets[0] == 0) return null
        return "${octets[0]}.${octets[1]}.${octets[2]}"
    }

    /**
     * Balaye les 254 adresses d'un /24 en deux temps :
     * 1. quelques ports témoins (+ repli ICMP/TCP echo) pour repérer les hôtes vivants ;
     * 2. tous les [ports] connus, uniquement sur ces hôtes.
     * Chaque appareil est remonté via [onDevice] dès qu'il est identifié.
     * [isCancelled] est consulté avant chaque hôte et chaque port.
     */
    fun scan(
        prefix: String,
        ports: List<Int> = COMMON_PORTS,
        discovery: List<Int> = DISCOVERY_PORTS,
        timeoutMs: Int = 250,
        parallelism: Int = 64,
        onProgress: (done: Int, total: Int, found: Int) -> Unit,
        onDevice: (Device) -> Unit,
        isCancelled: () -> Boolean
    ): List<Device> {
        val found = ArrayList<Device>()
        val doneCount = AtomicInteger(0)
        val stop = AtomicBoolean(false)
        val executor = Executors.newFixedThreadPool(parallelism)
        val total = 254

        fun stopped() = stop.get() || isCancelled()

        for (host in 1..total) {
            if (stopped()) break
            val ip = "$prefix.$host"
            executor.execute {
                try {
                    if (stopped()) return@execute

                    // 1. L'hôte est-il vivant ?
                    var present = false
                    for (port in discovery) {
                        if (stopped()) return@execute
                        if (isOpen(ip, port, timeoutMs)) {
                            present = true
                            break
                        }
                    }
                    if (!present && !stopped()) {
                        present = try {
                            InetAddress.getByName(ip).isReachable(timeoutMs)
                        } catch (e: Exception) {
                            false
                        }
                    }
                    if (!present || stopped()) return@execute

                    // 2. Inventaire complet des ports de cet hôte.
                    val open = ArrayList<Int>()
                    for (port in ports) {
                        if (stopped()) return@execute
                        if (isOpen(ip, port, timeoutMs)) open.add(port)
                    }
                    if (stopped()) return@execute

                    val device = Device(ip, reverseDns(ip), open.sorted())
                    synchronized(found) { found.add(device) }
                    onDevice(device)
                } finally {
                    val done = doneCount.incrementAndGet()
                    onProgress(done, total, synchronized(found) { found.size })
                }
            }
        }

        executor.shutdown()
        try {
            executor.awaitTermination(180, java.util.concurrent.TimeUnit.SECONDS)
        } catch (e: InterruptedException) {
            stop.set(true)
        }
        return synchronized(found) { found.sortedBy { ipToLong(it.ip) } }
    }

    private fun isOpen(ip: String, port: Int, timeoutMs: Int): Boolean = try {
        Socket().use { socket ->
            socket.connect(InetSocketAddress(ip, port), timeoutMs)
            true
        }
    } catch (e: Exception) {
        false
    }

    private fun reverseDns(ip: String): String = try {
        val name = InetAddress.getByName(ip).hostName
        if (name.isNullOrBlank() || name == ip) ip else name
    } catch (e: Exception) {
        ip
    }

    private fun ipToLong(ip: String): Long {
        val parts = ip.split('.')
        if (parts.size != 4) return 0L
        return parts[0].toLong() * 16777216L +
            parts[1].toLong() * 65536L +
            parts[2].toLong() * 256L +
            parts[3].toLong()
    }

    /**
     * Mémoire locale des appareils déjà scannés pour un sous-réseau donné.
     * Persistance via SharedPreferences, sous la clé "net.$prefix.devices".
     * Seuls [ip] et [customName] sont conservés.
     */
    private fun prefs(context: Context) =
        context.getSharedPreferences("netdev", Context.MODE_PRIVATE)

    private fun devicesKey(prefix: String) = "net.$prefix.devices"

    fun saveDevices(context: Context, prefix: String, devices: List<Device>) {
        prefs(context).edit().putString(devicesKey(prefix), jsonDevices(devices)).apply()
    }

    fun loadDevices(context: Context, prefix: String): List<Device> {
        val stored = prefs(context).getString(devicesKey(prefix), null) ?: return emptyList()
        return parseDevices(stored)
    }

    /**
     * Marque les appareils du scan comme "nouveaux" s’ils ne sont pas déjà connus,
     * et reprend le nom personnalisé stocké le cas échéant.
     */
    fun classify(current: List<Device>, known: List<Device>): List<Device> {
        val byIp = known.associateBy { it.ip }
        return current.map { device ->
            val prior = byIp[device.ip]
            device.copy(
                customName = prior?.customName ?: device.customName,
                isNew = prior == null
            )
        }
    }

    fun setCustomName(context: Context, prefix: String, ip: String, name: String) {
        val known = loadDevices(context, prefix)
        val entry = known.find { it.ip == ip } ?: return
        saveDevices(
            context,
            prefix,
            known.map { if (it.ip == ip) entry.copy(customName = name) else it }
        )
    }

    private fun jsonDevices(devices: List<Device>): String =
        devices.map { "${it.ip}|${it.customName}" }.joinToString(";")

    private fun parseDevices(stored: String): List<Device> {
        if (stored.isBlank()) return emptyList()
        return stored.split(';').mapNotNull { raw ->
            val parts = raw.split('|')
            val ip = parts.getOrElse(0) { "" }.trim()
            if (ip.isBlank()) return@mapNotNull null
            val customName = parts.getOrElse(1) { "" }.trim()
            Device(ip, reverseDns(ip), emptyList(), customName)
        }
    }
}
