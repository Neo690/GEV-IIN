package com.outil.memoire;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.VpnService;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * VPN local qui intercepte les requêtes DNS de l'appareil et les envoie en DNS over HTTPS.
 * Seule l'adresse virtuelle 10.111.222.1 est routée : le reste du trafic n'est pas touché.
 */
public class DnsVpnService extends VpnService {

    public static final String ACTION_START = "com.outil.memoire.action.START";
    public static final String ACTION_STOP = "com.outil.memoire.action.STOP";
    public static final String EXTRA_PROVIDER = "provider";
    public static final String EXTRA_RESTORE = "restore";
    public static final String EXTRA_START_DNS = "start_dns";

    public static volatile boolean running = false;
    public static volatile String provider = "cloudflare";
    public static volatile int queryCount = 0;
    public static volatile String lastError = null;
    public static volatile boolean blockAds = true;
    public static volatile int blockedCount = 0;

    private static volatile String[] blocklist;

    private static final String CHANNEL = "dns_prive";
    private static final int NOTIFICATION_ID = 42;
    private static final String CLIENT_ADDRESS = "10.111.222.2";
    private static final String VIRTUAL_DNS = "10.111.222.1";

    private ParcelFileDescriptor tun;
    private FileOutputStream tunOut;
    private ExecutorService pool;
    private Thread reader;
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback networkCallback;
    private volatile boolean networkCallbackReady = false;
    private final Handler networkHandler = new Handler(Looper.getMainLooper());
    private volatile Runnable pendingRestart;

    public static String providerLabel() {
        return labelFor(provider);
    }

    private static String labelFor(String name) {
        return "quad9".equals(name) ? "Quad9 9.9.9.9" : "Cloudflare 1.1.1.1";
    }

    public static Intent startIntent(Context context) {
        return startIntent(context, provider);
    }

    public static Intent startIntent(Context context, String requested) {
        Intent intent = new Intent(context, DnsVpnService.class);
        intent.setAction(ACTION_START);
        intent.putExtra(EXTRA_PROVIDER, requested);
        return intent;
    }

    public static Intent restoreIntent(Context context) {
        Intent intent = startIntent(context);
        intent.putExtra(EXTRA_RESTORE, true);
        return intent;
    }

    public static Intent stopIntent(Context context) {
        Intent intent = new Intent(context, DnsVpnService.class);
        intent.setAction(ACTION_STOP);
        return intent;
    }

    public static Intent permissionIntent(Context context) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.putExtra(EXTRA_START_DNS, true);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return intent;
    }

    public static void startService(Context context, Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(intent);
        } else {
            context.startService(intent);
        }
    }

    public static PendingIntent startPendingIntent(Context context, int requestCode) {
        Intent intent = startIntent(context);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return PendingIntent.getForegroundService(context, requestCode, intent, pendingFlags());
        }
        return PendingIntent.getService(context, requestCode, intent, pendingFlags());
    }

    public static PendingIntent stopPendingIntent(Context context, int requestCode) {
        return PendingIntent.getService(context, requestCode, stopIntent(context), pendingFlags());
    }

    public static PendingIntent permissionPendingIntent(Context context, int requestCode) {
        return PendingIntent.getActivity(context, requestCode, permissionIntent(context),
                pendingFlags());
    }

    private static int pendingFlags() {
        return PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
    }

    private boolean isAutoStartEnabled() {
        return getSharedPreferences("outil", MODE_PRIVATE).getBoolean("dns_auto_start", false);
    }

    private void setAutoStart(boolean enabled) {
        getSharedPreferences("outil", MODE_PRIVATE).edit()
                .putBoolean("dns_auto_start", enabled).apply();
    }

    private void registerNetworkCallback() {
        if (networkCallback != null) return;
        connectivityManager = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        if (connectivityManager == null) return;
        NetworkRequest request = new NetworkRequest.Builder()
                .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                .addTransportType(NetworkCapabilities.TRANSPORT_CELLULAR)
                .addTransportType(NetworkCapabilities.TRANSPORT_ETHERNET)
                .build();
        networkCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network network) {
                if (!running || !networkCallbackReady) return;
                scheduleTunnelRestart();
            }

            @Override
            public void onLost(Network network) {
                if (!running || !networkCallbackReady) return;
                scheduleTunnelRestart();
            }
        };
        try {
            connectivityManager.registerNetworkCallback(request, networkCallback);
        } catch (Exception ignored) {
            networkCallback = null;
            return;
        }
        networkHandler.postDelayed(new Runnable() {
            @Override
            public void run() {
                networkCallbackReady = true;
            }
        }, 2000);
    }

    private void scheduleTunnelRestart() {
        if (pendingRestart != null) networkHandler.removeCallbacks(pendingRestart);
        pendingRestart = new Runnable() {
            @Override
            public void run() {
                pendingRestart = null;
                if (running && isAutoStartEnabled()) {
                    restartTunnel();
                }
            }
        };
        networkHandler.postDelayed(pendingRestart, 1500);
    }

    private void restartTunnel() {
        if (!running || !isAutoStartEnabled()) return;
        String current = provider;
        shutdown();
        start(current);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        registerNetworkCallback();
    }

    @Override
    public void onRevoke() {
        setAutoStart(false);
        shutdown();
        stopSelf();
        super.onRevoke();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? ACTION_START : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            setAutoStart(false);
            shutdown();
            stopSelf();
            return START_NOT_STICKY;
        }

        boolean restore = intent == null || intent.getBooleanExtra(EXTRA_RESTORE, false);
        if (restore) {
            if (!isAutoStartEnabled()) {
                stopSelf();
                return START_NOT_STICKY;
            }
        } else {
            setAutoStart(true);
        }

        String requested = intent == null ? null : intent.getStringExtra(EXTRA_PROVIDER);
        if (requested == null) requested = provider;

        if (running) {
            provider = requested;
            DnsTileService.refresh(this);
            DnsWidgetProvider.updateAll(this);
            return START_STICKY;
        }
        start(requested);
        return START_STICKY;
    }

    private void start(String requested) {
        lastError = null;
        startForeground(NOTIFICATION_ID, buildNotification(requested));

        Builder builder = new Builder();
        builder.setSession("Outil · DNS privé");
        builder.addAddress(CLIENT_ADDRESS, 32);
        builder.addDnsServer(VIRTUAL_DNS);
        builder.addRoute("10.111.222.0", 24);
        builder.setMtu(1500);
        builder.setBlocking(true);

        try {
            tun = builder.establish();
        } catch (Exception e) {
            lastError = "activation impossible : " + e.getMessage();
            stopSelf();
            return;
        }
        if (tun == null) {
            lastError = "autorisation VPN refusée";
            stopSelf();
            return;
        }

        provider = requested;
        queryCount = 0;
        blockedCount = 0;
        ensureBlocklist(getApplicationContext());
        DomainRules.ensureLoaded(getApplicationContext());
        running = true;
        DnsTileService.refresh(this);
        DnsWidgetProvider.updateAll(this);
        pool = Executors.newFixedThreadPool(4);

        reader = new Thread(new Runnable() {
            @Override
            public void run() {
                readLoop();
            }
        }, "dns-tun-reader");
        reader.start();
    }

    private void readLoop() {
        byte[] buffer = new byte[32767];
        try {
            FileInputStream in = new FileInputStream(tun.getFileDescriptor());
            tunOut = new FileOutputStream(tun.getFileDescriptor());
            int length;
            while (running && (length = in.read(buffer)) > 0) {
                final byte[] packet = Arrays.copyOf(buffer, length);
                pool.execute(new Runnable() {
                    @Override
                    public void run() {
                        process(packet);
                    }
                });
            }
        } catch (Exception e) {
            if (running) lastError = "lecture interrompue : " + e.getMessage();
        }
    }

    private void process(byte[] packet) {
        try {
            if (packet.length < 28) return;
            if ((packet[0] >> 4) != 4) return;
            int ihl = (packet[0] & 0x0F) * 4;
            if (ihl < 20 || packet.length < ihl + 8) return;
            if ((packet[9] & 0xFF) != 17) return;

            int total = ((packet[2] & 0xFF) << 8) | (packet[3] & 0xFF);
            if (total < ihl + 8 || total > packet.length) total = packet.length;

            int srcPort = ((packet[ihl] & 0xFF) << 8) | (packet[ihl + 1] & 0xFF);
            int dstPort = ((packet[ihl + 2] & 0xFF) << 8) | (packet[ihl + 3] & 0xFF);
            if (dstPort != 53) return;

            int udpLength = ((packet[ihl + 4] & 0xFF) << 8) | (packet[ihl + 5] & 0xFF);
            int payloadLength = udpLength - 8;
            if (payloadLength <= 0 || ihl + 8 + payloadLength > total) return;

            byte[] query = Arrays.copyOfRange(packet, ihl + 8, ihl + 8 + payloadLength);
            String name = queryName(query);
            boolean whitelisted = name != null && DomainRules.isWhitelisted(name);

            if (blockAds && !whitelisted && name != null
                    && (DomainRules.isBlacklisted(name) || isBlocked(name))) {
                byte[] denied = nxdomain(query);
                if (denied != null) {
                    write(buildReply(packet, ihl, srcPort, dstPort, denied));
                    blockedCount++;
                    DnsLog.add(getApplicationContext(), name, true);
                    return;
                }
            }

            byte[] answer;
            try {
                answer = resolveDoh(query);
            } catch (Exception e) {
                lastError = "DoH : " + e.getMessage();
                try {
                    answer = resolveUdpFallback(query);
                } catch (Exception fallback) {
                    lastError = "DoH et repli indisponibles";
                    return;
                }
            }
            if (answer == null || answer.length == 0) return;

            byte[] reply = buildReply(packet, ihl, srcPort, dstPort, answer);
            write(reply);
            queryCount++;
            if (name != null) {
                DnsLog.add(getApplicationContext(), name, false);
            }
        } catch (Exception e) {
            lastError = "paquet ignoré : " + e.getMessage();
        }
    }

    private synchronized void write(byte[] reply) {
        try {
            if (tunOut != null) {
                tunOut.write(reply);
                tunOut.flush();
            }
        } catch (Exception e) {
            lastError = "écriture : " + e.getMessage();
        }
    }

    private byte[] buildReply(byte[] request, int ihl, int srcPort, int dstPort, byte[] answer) {
        int total = 20 + 8 + answer.length;
        byte[] reply = new byte[total];

        reply[0] = 0x45;
        reply[1] = 0;
        reply[2] = (byte) (total >> 8);
        reply[3] = (byte) (total & 0xFF);
        reply[4] = 0;
        reply[5] = 0;
        reply[6] = 0x40;
        reply[7] = 0;
        reply[8] = 64;
        reply[9] = 17;

        System.arraycopy(request, 16, reply, 12, 4);
        System.arraycopy(request, 12, reply, 16, 4);

        int sum = 0;
        for (int i = 0; i < 20; i += 2) {
            sum += ((reply[i] & 0xFF) << 8) | (reply[i + 1] & 0xFF);
        }
        while ((sum >> 16) != 0) {
            sum = (sum & 0xFFFF) + (sum >> 16);
        }
        sum = ~sum & 0xFFFF;
        reply[10] = (byte) (sum >> 8);
        reply[11] = (byte) (sum & 0xFF);

        reply[20] = (byte) (dstPort >> 8);
        reply[21] = (byte) (dstPort & 0xFF);
        reply[22] = (byte) (srcPort >> 8);
        reply[23] = (byte) (srcPort & 0xFF);
        int udpLength = 8 + answer.length;
        reply[24] = (byte) (udpLength >> 8);
        reply[25] = (byte) (udpLength & 0xFF);
        reply[26] = 0;
        reply[27] = 0;

        System.arraycopy(answer, 0, reply, 28, answer.length);

        // Checksum UDP avec pseudo-en-tete IPv4 : sans lui, Android peut rejeter la reponse.
        int udpSum = 0;
        for (int i = 12; i < 20; i += 2) {
            udpSum += ((reply[i] & 0xFF) << 8) | (reply[i + 1] & 0xFF);
        }
        udpSum += 17;
        udpSum += udpLength;
        for (int i = 20; i < total; i += 2) {
            int high = reply[i] & 0xFF;
            int low = (i + 1 < total) ? (reply[i + 1] & 0xFF) : 0;
            udpSum += (high << 8) | low;
        }
        while ((udpSum >> 16) != 0) {
            udpSum = (udpSum & 0xFFFF) + (udpSum >> 16);
        }
        udpSum = ~udpSum & 0xFFFF;
        if (udpSum == 0) udpSum = 0xFFFF;
        reply[26] = (byte) (udpSum >> 8);
        reply[27] = (byte) (udpSum & 0xFF);

        return reply;
    }

    private byte[] resolveDoh(byte[] query) throws Exception {
        // Adresse IP en dur : resoudre le nom du resolveur passerait par ce meme tunnel.
        String endpoint = "quad9".equals(provider)
                ? "https://9.9.9.9/dns-query"
                : "https://1.1.1.1/dns-query";

        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(endpoint).openConnection();
            connection.setConnectTimeout(6000);
            connection.setReadTimeout(6000);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/dns-message");
            connection.setRequestProperty("Accept", "application/dns-message");
            connection.setFixedLengthStreamingMode(query.length);

            OutputStream out = connection.getOutputStream();
            out.write(query);
            out.close();

            int code = connection.getResponseCode();
            if (code != 200) throw new Exception("HTTP " + code);

            InputStream in = connection.getInputStream();
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            int read;
            while ((read = in.read(chunk)) > 0) {
                buffer.write(chunk, 0, read);
            }
            in.close();
            return buffer.toByteArray();
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    /** Charge la liste de blocage embarquee (domaines publicitaires et traqueurs). */
    public static synchronized void ensureBlocklist(Context context) {
        if (blocklist != null) return;
        List<String> domains = new ArrayList<String>(80000);
        try {
            BufferedReader reader = new BufferedReader(new InputStreamReader(
                    context.getResources().openRawResource(R.raw.blocklist), StandardCharsets.UTF_8));
            String line;
            while ((line = reader.readLine()) != null) {
                line = line.trim();
                if (line.length() > 3) domains.add(line);
            }
            reader.close();
        } catch (Exception e) {
            lastError = "liste de blocage illisible : " + e.getMessage();
        }
        Collections.sort(domains);
        blocklist = domains.toArray(new String[0]);
    }

    public static int blocklistSize() {
        String[] list = blocklist;
        return list == null ? 0 : list.length;
    }

    private static boolean isBlocked(String name) {
        String[] list = blocklist;
        if (list == null) return false;
        String candidate = name;
        while (candidate != null && candidate.indexOf('.') > 0) {
            if (Arrays.binarySearch(list, candidate) >= 0) return true;
            candidate = candidate.substring(candidate.indexOf('.') + 1);
        }
        return false;
    }

    private static String queryName(byte[] dns) {
        if (dns.length < 13) return null;
        StringBuilder name = new StringBuilder();
        int pos = 12;
        while (pos < dns.length) {
            int length = dns[pos] & 0xFF;
            if (length == 0) break;
            if ((length & 0xC0) != 0) return null;
            pos++;
            if (pos + length > dns.length) return null;
            if (name.length() > 0) name.append('.');
            for (int i = 0; i < length; i++) {
                name.append((char) (dns[pos + i] & 0xFF));
            }
            pos += length;
        }
        if (name.length() == 0) return null;
        return name.toString().toLowerCase(Locale.ROOT);
    }

    /** Reponse NXDOMAIN : la requete est refusee sans sortir du telephone. */
    private static byte[] nxdomain(byte[] query) {
        int end = questionEnd(query);
        if (end <= 12) return null;
        byte[] answer = Arrays.copyOf(query, end);
        answer[2] = (byte) 0x81;
        answer[3] = (byte) 0x83;
        answer[4] = query[4];
        answer[5] = query[5];
        answer[6] = 0;
        answer[7] = 0;
        answer[8] = 0;
        answer[9] = 0;
        answer[10] = 0;
        answer[11] = 0;
        return answer;
    }

    private static int questionEnd(byte[] dns) {
        int pos = 12;
        while (pos < dns.length) {
            int length = dns[pos] & 0xFF;
            if (length == 0) {
                pos++;
                break;
            }
            if ((length & 0xC0) != 0) return -1;
            pos += length + 1;
        }
        if (pos + 4 > dns.length) return -1;
        return pos + 4;
    }

    /** Repli en DNS classique, hors tunnel, pour ne jamais couper la resolution. */
    private byte[] resolveUdpFallback(byte[] query) throws Exception {
        DatagramSocket socket = new DatagramSocket();
        try {
            protect(socket);
            socket.setSoTimeout(4000);
            socket.send(new DatagramPacket(query, query.length,
                    InetAddress.getByName("1.1.1.1"), 53));
            byte[] buffer = new byte[4096];
            DatagramPacket response = new DatagramPacket(buffer, buffer.length);
            socket.receive(response);
            return Arrays.copyOf(response.getData(), response.getLength());
        } finally {
            socket.close();
        }
    }

    private Notification buildNotification(String name) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL, "DNS privé", NotificationManager.IMPORTANCE_LOW);
                channel.setShowBadge(false);
                manager.createNotificationChannel(channel);
            }
        }

        PendingIntent pending = PendingIntent.getActivity(this, 0,
                new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);

        Intent stopIntent = new Intent(this, DnsVpnService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(this, 1, stopIntent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        Notification.Action stopAction = new Notification.Action.Builder(
                Icon.createWithResource(this, R.drawable.ic_dns_notification),
                "Couper", stopPending).build();

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL)
                : new Notification.Builder(this);

        return builder
                .setContentTitle("DNS privé actif")
                .setContentText("Requêtes chiffrées via " + labelFor(name)
                        + ". Le bouton Couper arrête le VPN.")
                .setSmallIcon(R.drawable.ic_dns_notification)
                .setOngoing(true)
                .setContentIntent(pending)
                .addAction(stopAction)
                .build();
    }

    private void shutdown() {
        boolean wasRunning = running;
        running = false;
        if (wasRunning) {
            DnsTileService.refresh(this);
            DnsWidgetProvider.updateAll(this);
        }
        try {
            if (tun != null) tun.close();
        } catch (Exception ignored) {
        }
        tun = null;
        tunOut = null;
        if (pool != null) pool.shutdownNow();
        pool = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
    }

    @Override
    public void onDestroy() {
        if (networkHandler != null) {
            networkHandler.removeCallbacksAndMessages(null);
        }
        if (networkCallback != null && connectivityManager != null) {
            try {
                connectivityManager.unregisterNetworkCallback(networkCallback);
            } catch (Exception ignored) {
            }
            networkCallback = null;
        }
        shutdown();
        super.onDestroy();
    }
}
