package com.outil.memoire;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.ActivityManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.provider.Settings;
import android.content.IntentFilter;
import android.content.res.ColorStateList;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Typeface;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.ProxyInfo;
import android.net.VpnService;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Debug;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.StatFs;
import android.os.SystemClock;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends Activity {

    private static final int REQ_VPN = 1001;

    private int COL_BG;
    private int COL_PANEL;
    private int COL_TEXT;
    private int COL_MUTED;
    private int COL_ACCENT;
    private int COL_WARN;
    private int COL_OK;

    private boolean darkMode;

    private static final String WEBRTC_HTML =
            "<!doctype html><html><body><script>"
            + "function reportDone(){try{LeakBridge.done();}catch(e){}}"
            + "try{"
            + "var pc=new RTCPeerConnection({iceServers:["
            + "{urls:'stun:stun.l.google.com:19302'},"
            + "{urls:'stun:stun1.l.google.com:19302'}]});"
            + "pc.createDataChannel('leak');"
            + "pc.onicecandidate=function(e){"
            + "if(e.candidate&&e.candidate.candidate){"
            + "LeakBridge.candidate(e.candidate.candidate);}};"
            + "pc.onicegatheringstatechange=function(){"
            + "if(pc.iceGatheringState==='complete'){reportDone();}};"
            + "pc.createOffer().then(function(o){return pc.setLocalDescription(o);})"
            + ".catch(function(){});"
            + "}catch(e){}"
            + "setTimeout(reportDone,5000);"
            + "</script></body></html>";

    private final Handler ui = new Handler(Looper.getMainLooper());

    private TextView[] tabViews = new TextView[5];
    private ScrollView[] panels = new ScrollView[5];
    private int currentTab = 0;

    private TextView tvPercent;
    private TextView tvMemLine;
    private ProgressBar pbMem;
    private TextView tvUsed;
    private TextView tvFree;
    private TextView tvTotal;
    private TextView tvCommit;
    private TextView tvAppMem;
    private TextView tvMemStatus;
    private MemoryGraphView memGraph;

    private TextView tvPublicIp;
    private TextView tvPublicDetail;
    private TextView tvNetStatus;
    private TextView tvIfaces;
    private TextView tvDnsServers;
    private TextView tvVpnStateNet;
    private TextView tvNetRx;
    private TextView tvNetTx;

    private TextView tvSysCpu;
    private TextView tvSysDisk;
    private TextView tvSysUptime;
    private TextView tvSysOs;
    private TextView tvSysStatus;
    private TextView tvSysBattery;
    private TextView tvSysCpuDetail;

    private TextView tvPrivIp;
    private TextView tvPrivResolver;
    private TextView tvPrivDns;
    private TextView tvPrivV6;
    private TextView tvPrivProxy;
    private TextView tvPrivStatus;
    private TextView tvVerdict;
    private TextView tvVpnState;

    private String publicIp;
    private String selectedProvider = "cloudflare";
    private Button btnBlock;
    private TextView tvBlockStatus;
    private TextView tvHomeIp;
    private TextView tvHomeProvider;
    private TextView tvHomeDns;
    private TextView tvHomeCounters;
    private TextView tvHomeBlock;
    private Button btnHomeVpn;
    private EditText etLat;
    private EditText etLon;
    private Button btnGps;
    private TextView tvGpsStatus;
    private android.content.SharedPreferences prefs;

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            if (currentTab == 1) refreshMemory();
            refreshVpnState();
            ui.postDelayed(this, 2000);
        }
    };

    private void initColors() {
        if (darkMode) {
            COL_BG = Color.rgb(22, 24, 28);
            COL_PANEL = Color.rgb(32, 35, 41);
            COL_TEXT = Color.rgb(232, 234, 238);
            COL_MUTED = Color.rgb(150, 156, 166);
            COL_ACCENT = Color.rgb(64, 158, 255);
            COL_WARN = Color.rgb(255, 138, 61);
            COL_OK = Color.rgb(78, 201, 120);
        } else {
            COL_BG = Color.rgb(245, 246, 248);
            COL_PANEL = Color.rgb(255, 255, 255);
            COL_TEXT = Color.rgb(30, 30, 34);
            COL_MUTED = Color.rgb(120, 124, 132);
            COL_ACCENT = Color.rgb(20, 110, 220);
            COL_WARN = Color.rgb(210, 90, 20);
            COL_OK = Color.rgb(40, 160, 80);
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("outil", MODE_PRIVATE);
        DnsVpnService.blockAds = prefs.getBoolean("block_ads", true);
        selectedProvider = prefs.getString("provider", "cloudflare");
        darkMode = prefs.getBoolean("dark_mode", true);
        initColors();
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 2002);
        }
        setContentView(buildUi());
        switchTab(0);
        ui.post(ticker);
        handleStartDnsIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleStartDnsIntent(intent);
    }

    private void handleStartDnsIntent(Intent intent) {
        if (intent == null
                || !intent.getBooleanExtra(DnsVpnService.EXTRA_START_DNS, false)) return;
        intent.removeExtra(DnsVpnService.EXTRA_START_DNS);
        if (DnsVpnService.running) return;
        switchTab(4);
        toggleVpn("cloudflare");
    }

    @Override
    protected void onDestroy() {
        ui.removeCallbacks(ticker);
        super.onDestroy();
    }

    // ------------------------------------------------------------------ UI

    private View buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(COL_BG);
        root.setPadding(dp(14), dp(12), dp(14), dp(8));

        TextView header = label("Outil Mémoire, Réseau & Système", 18, COL_TEXT, true);
        root.addView(header);

        TextView subtitle = label(
                "Surveillance, libération de mémoire · adresse IP, DNS, connectivité · entretien Android",
                11, COL_MUTED, false);
        LinearLayout.LayoutParams subParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        subParams.topMargin = dp(2);
        subtitle.setLayoutParams(subParams);
        root.addView(subtitle);

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams barParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(40));
        barParams.topMargin = dp(12);
        bar.setLayoutParams(barParams);

        String[] names = {"Accueil", "Mémoire", "Réseau", "Système", "Confid."};
        for (int i = 0; i < names.length; i++) {
            final int index = i;
            TextView tab = label(names[i], 9.5f, COL_TEXT, true);
            tab.setGravity(Gravity.CENTER);
            tab.setBackgroundColor(COL_PANEL);
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                    0, ViewGroup.LayoutParams.MATCH_PARENT, 1f);
            params.setMargins(dp(1), 0, dp(1), 0);
            tab.setLayoutParams(params);
            tab.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    switchTab(index);
                }
            });
            tabViews[i] = tab;
            bar.addView(tab);
        }
        root.addView(bar);

        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams contentParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f);
        contentParams.topMargin = dp(10);
        content.setLayoutParams(contentParams);

        panels[0] = panelContent(buildHomePanel());
        panels[1] = panelContent(buildMemoryPanel());
        panels[2] = panelContent(buildNetworkPanel());
        panels[3] = panelContent(buildSystemPanel());
        panels[4] = panelContent(buildPrivacyPanel());
        for (ScrollView panel : panels) {
            content.addView(panel);
        }
        root.addView(content);

        return root;
    }

    private ScrollView panelContent(LinearLayout body) {
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(COL_BG);
        scroll.addView(body);
        scroll.setVisibility(View.GONE);
        return scroll;
    }

    private LinearLayout column() {
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setBackgroundColor(COL_BG);
        column.setPadding(dp(2), 0, dp(2), dp(20));
        return column;
    }

    private void switchTab(int index) {
        currentTab = index;
        for (int i = 0; i < 5; i++) {
            panels[i].setVisibility(i == index ? View.VISIBLE : View.GONE);
            tabViews[i].setBackgroundColor(i == index ? COL_ACCENT : COL_PANEL);
            tabViews[i].setTextColor(i == index ? Color.WHITE : COL_TEXT);
        }
        if (index == 0) refreshHome();
        if (index == 1) refreshMemory();
        if (index == 2) {
            refreshLocalNetwork();
            if (publicIp == null) startDiagnostic();
        }
        if (index == 3) refreshSystem();
        if (index == 4) startDiagnostic();
    }

    private LinearLayout buildHomePanel() {
        LinearLayout col = column();

        col.addView(label("IP publique actuelle", 10.5f, COL_MUTED, false));
        tvHomeIp = label("—", 26, COL_ACCENT, false);
        tvHomeIp.setTypeface(Typeface.MONOSPACE);
        LinearLayout.LayoutParams ipParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ipParams.topMargin = dp(4);
        tvHomeIp.setLayoutParams(ipParams);
        col.addView(tvHomeIp);

        tvHomeProvider = label("", 10.5f, COL_MUTED, false);
        col.addView(tvHomeProvider);

        LinearLayout dnsBox = section(col, "DNS privé");
        tvHomeDns = label("—", 13, COL_TEXT, true);
        dnsBox.addView(tvHomeDns);

        tvHomeCounters = label("—", 10, COL_MUTED, false);
        LinearLayout.LayoutParams counterParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        counterParams.topMargin = dp(6);
        tvHomeCounters.setLayoutParams(counterParams);
        dnsBox.addView(tvHomeCounters);

        tvHomeBlock = label("—", 10, COL_MUTED, false);
        LinearLayout.LayoutParams blockParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        blockParams.topMargin = dp(6);
        tvHomeBlock.setLayoutParams(blockParams);
        dnsBox.addView(tvHomeBlock);

        btnHomeVpn = actionButton("Activer le DNS privé", true);
        LinearLayout.LayoutParams vpnParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        vpnParams.topMargin = dp(10);
        btnHomeVpn.setLayoutParams(vpnParams);
        btnHomeVpn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (DnsVpnService.running) {
                    stopVpn();
                } else {
                    toggleVpn(selectedProvider);
                }
            }
        });
        dnsBox.addView(btnHomeVpn);

        Button refreshHome = actionButton("Rafraîchir l'IP", false);
        LinearLayout.LayoutParams refreshParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        refreshParams.topMargin = dp(14);
        refreshHome.setLayoutParams(refreshParams);
        refreshHome.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                refreshHome();
            }
        });
        col.addView(refreshHome);

        TextView hint = label("Le DNS privé ne route que le DNS vers 1.1.1.1 en HTTPS : "
                + "le reste de votre trafic garde votre IP. Un VPN complet reste nécessaire pour la masquer.",
                10.5f, COL_WARN, false);
        LinearLayout.LayoutParams hintParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hintParams.topMargin = dp(14);
        hint.setLayoutParams(hintParams);
        col.addView(hint);

        return col;
    }

    private void refreshHome() {
        updateHomeStatus();
        tvHomeIp.setText(publicIp == null ? "recherche..." : publicIp);
        new Thread(new Runnable() {
            @Override
            public void run() {
                final String ip = fetchPublicIp();
                final String detail = ip == null ? "" : fetchProvider(ip);
                ui.post(new Runnable() {
                    @Override
                    public void run() {
                        publicIp = ip;
                        tvHomeIp.setText(ip == null ? "indéterminée" : ip);
                        tvHomeProvider.setText(detail);
                        updateHomeStatus();
                    }
                });
            }
        }).start();
    }

    private void updateHomeStatus() {
        if (tvHomeDns == null) return;
        boolean running = DnsVpnService.running;
        tvHomeDns.setText(running
                ? "Actif · " + DnsVpnService.providerLabel()
                : "Arrêté");
        tvHomeDns.setTextColor(running ? COL_OK : COL_WARN);
        tvHomeCounters.setText(running
                ? DnsVpnService.queryCount + " requêtes chiffrées · "
                + DnsVpnService.blockedCount + " bloquée(s) depuis l'activation"
                : "Vos requêtes DNS sortent en clair vers le fournisseur d'accès.");
        tvHomeBlock.setText(DnsVpnService.blockAds
                ? "Blocage publicités et traqueurs : actif"
                : "Blocage publicités et traqueurs : désactivé");
        tvHomeBlock.setTextColor(DnsVpnService.blockAds ? COL_OK : COL_MUTED);
        btnHomeVpn.setText(running ? "Couper le DNS privé" : "Activer le DNS privé");
        btnHomeVpn.setBackgroundColor(running ? COL_PANEL : COL_ACCENT);
    }

    private LinearLayout buildMemoryPanel() {
        LinearLayout col = column();

        tvPercent = label("-- %", 32, COL_ACCENT, true);
        col.addView(tvPercent);

        tvMemLine = label("Lecture en cours...", 12, COL_MUTED, false);
        LinearLayout.LayoutParams lineParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tvMemLine.setLayoutParams(lineParams);
        col.addView(tvMemLine);

        pbMem = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        pbMem.setMax(100);
        pbMem.setProgressTintList(ColorStateList.valueOf(COL_ACCENT));
        pbMem.setProgressBackgroundTintList(ColorStateList.valueOf(COL_PANEL));
        LinearLayout.LayoutParams barParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(12));
        barParams.topMargin = dp(10);
        pbMem.setLayoutParams(barParams);
        col.addView(pbMem);

        memGraph = new MemoryGraphView(this);
        LinearLayout.LayoutParams graphParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(90));
        graphParams.topMargin = dp(12);
        memGraph.setLayoutParams(graphParams);
        col.addView(memGraph);

        LinearLayout numbers = new LinearLayout(this);
        numbers.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams numbersParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        numbersParams.topMargin = dp(10);
        numbers.setLayoutParams(numbersParams);

        tvUsed = label("Utilisée : --", 11, COL_TEXT, false);
        tvFree = label("Libre : --", 11, COL_TEXT, false);
        LinearLayout left = new LinearLayout(this);
        left.setOrientation(LinearLayout.VERTICAL);
        left.setLayoutParams(new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        left.addView(tvUsed);
        left.addView(tvFree);

        tvTotal = label("Total : --", 11, COL_TEXT, false);
        tvCommit = label("Engagée : --", 11, COL_TEXT, false);
        LinearLayout right = new LinearLayout(this);
        right.setOrientation(LinearLayout.VERTICAL);
        right.setLayoutParams(new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        right.addView(tvTotal);
        right.addView(tvCommit);

        numbers.addView(left);
        numbers.addView(right);
        col.addView(numbers);

        LinearLayout box = section(col, "Détail de l'application");
        tvAppMem = label("--", 11, COL_TEXT, false);
        tvAppMem.setTypeface(Typeface.MONOSPACE);
        box.addView(tvAppMem);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams actionsParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        actionsParams.topMargin = dp(14);
        actions.setLayoutParams(actionsParams);

        Button refresh = actionButton("Rafraîchir", false);
        LinearLayout.LayoutParams p1 = new LinearLayout.LayoutParams(0, dp(38), 1f);
        p1.setMargins(0, 0, dp(6), 0);
        refresh.setLayoutParams(p1);
        refresh.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                refreshMemory();
            }
        });
        actions.addView(refresh);

        Button release = actionButton("Libérer la mémoire", true);
        LinearLayout.LayoutParams p2 = new LinearLayout.LayoutParams(0, dp(38), 1.5f);
        release.setLayoutParams(p2);
        release.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                releaseMemory();
            }
        });
        actions.addView(release);
        col.addView(actions);

        tvMemStatus = label("Prêt.", 10.5f, COL_MUTED, false);
        LinearLayout.LayoutParams statusParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        statusParams.topMargin = dp(10);
        tvMemStatus.setLayoutParams(statusParams);
        col.addView(tvMemStatus);

        TextView hint = label("Android gère lui-même la RAM et interdit à une application de tuer "
                + "les processus des autres : ce bouton vide le cache de l'outil et rend la mémoire "
                + "qu'il occupe, rien de plus. Les chiffres, eux, sont ceux du système.",
                10.5f, COL_WARN, false);
        LinearLayout.LayoutParams hintParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hintParams.topMargin = dp(12);
        hint.setLayoutParams(hintParams);
        col.addView(hint);

        return col;
    }

    private LinearLayout buildNetworkPanel() {
        LinearLayout col = column();

        col.addView(label("IP publique actuelle", 10.5f, COL_MUTED, false));
        tvPublicIp = label("—", 22, COL_ACCENT, false);
        tvPublicIp.setTypeface(Typeface.MONOSPACE);
        LinearLayout.LayoutParams ipParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ipParams.topMargin = dp(4);
        tvPublicIp.setLayoutParams(ipParams);
        col.addView(tvPublicIp);

        tvPublicDetail = label("", 10.5f, COL_MUTED, false);
        col.addView(tvPublicDetail);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams actionsParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        actionsParams.topMargin = dp(10);
        actions.setLayoutParams(actionsParams);

        Button refreshIp = actionButton("Actualiser l'IP", true);
        LinearLayout.LayoutParams p1 = new LinearLayout.LayoutParams(0, dp(38), 1f);
        p1.setMargins(0, 0, dp(6), 0);
        refreshIp.setLayoutParams(p1);
        refreshIp.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                startDiagnostic();
            }
        });
        actions.addView(refreshIp);

        Button copyIp = actionButton("Copier l'IP", false);
        copyIp.setLayoutParams(new LinearLayout.LayoutParams(0, dp(38), 1f));
        copyIp.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                copyToClipboard();
            }
        });
        actions.addView(copyIp);
        col.addView(actions);

        LinearLayout dnsBox = section(col, "DNS chiffré (seul réglage réseau possible sans root)");
        tvVpnStateNet = label("DNS privé : arrêté", 11, COL_TEXT, false);
        dnsBox.addView(tvVpnStateNet);

        Button toggle = actionButton("Activer le DNS privé", true);
        LinearLayout.LayoutParams toggleParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        toggleParams.topMargin = dp(8);
        toggle.setLayoutParams(toggleParams);
        toggle.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                toggleVpn(selectedProvider);
            }
        });
        dnsBox.addView(toggle);

        TextView dnsNote = label("Un proxy système ne peut pas être réglé par une application "
                + "Android : le DNS chiffré via VPN local est la seule action réelle sur la "
                + "connexion.", 10, COL_WARN, false);
        LinearLayout.LayoutParams dnsNoteParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        dnsNoteParams.topMargin = dp(8);
        dnsNote.setLayoutParams(dnsNoteParams);
        dnsBox.addView(dnsNote);

        LinearLayout ifaceBox = section(col, "Interfaces réseau et adresses");
        tvIfaces = label("--", 11, COL_TEXT, false);
        tvIfaces.setTypeface(Typeface.MONOSPACE);
        ifaceBox.addView(tvIfaces);

        LinearLayout dnsListBox = section(col, "Serveurs DNS de l'interface active");
        tvDnsServers = label("--", 11, COL_TEXT, false);
        tvDnsServers.setTypeface(Typeface.MONOSPACE);
        dnsListBox.addView(tvDnsServers);

        LinearLayout throughputBox = section(col, "Débit réseau (mesure sur 1 s)");
        LinearLayout tpRow = new LinearLayout(this);
        tpRow.setOrientation(LinearLayout.HORIZONTAL);
        tpRow.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        tvNetRx = label("Réception : --", 11, COL_OK, false);
        tvNetTx = label("Émission : --", 11, COL_ACCENT, false);
        LinearLayout tpLeft = new LinearLayout(this);
        tpLeft.setOrientation(LinearLayout.VERTICAL);
        tpLeft.setLayoutParams(new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        tpLeft.addView(tvNetRx);
        LinearLayout tpRight = new LinearLayout(this);
        tpRight.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams tpRightParams = new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        tpRightParams.leftMargin = dp(10);
        tpRight.setLayoutParams(tpRightParams);
        tpRight.addView(tvNetTx);
        tpRow.addView(tpLeft);
        tpRow.addView(tpRight);
        throughputBox.addView(tpRow);

        Button test = actionButton("Tester la connexion", true);
        LinearLayout.LayoutParams testParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        testParams.topMargin = dp(14);
        test.setLayoutParams(testParams);
        test.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                testConnection();
            }
        });
        col.addView(test);

        tvNetStatus = label("Prêt.", 10.5f, COL_MUTED, false);
        LinearLayout.LayoutParams statusParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        statusParams.topMargin = dp(10);
        tvNetStatus.setLayoutParams(statusParams);
        col.addView(tvNetStatus);

        return col;
    }

    private LinearLayout buildSystemPanel() {
        LinearLayout col = column();

        tvSysCpu = label("Processeur : --", 12, COL_TEXT, false);
        tvSysDisk = label("Stockage : --", 12, COL_TEXT, false);
        tvSysUptime = label("Démarrage : --", 12, COL_TEXT, false);
        tvSysOs = label("Système : --", 12, COL_TEXT, false);
        tvSysBattery = label("Batterie : --", 12, COL_TEXT, false);
        tvSysCpuDetail = label("Fréquence CPU : --", 12, COL_TEXT, false);
        LinearLayout.LayoutParams gap = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        gap.topMargin = dp(8);
        tvSysDisk.setLayoutParams(gap);
        tvSysUptime.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        tvSysOs.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        col.addView(tvSysCpu);
        col.addView(tvSysDisk);
        col.addView(tvSysUptime);
        col.addView(tvSysOs);
        col.addView(tvSysBattery);
        col.addView(tvSysCpuDetail);

        LinearLayout maint = section(col, "Entretien");
        Button clean = actionButton("Vider les fichiers temporaires", true);
        LinearLayout.LayoutParams cleanParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        clean.setLayoutParams(cleanParams);
        clean.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                clearCache();
            }
        });
        maint.addView(clean);

        Button refresh = actionButton("Actualiser", false);
        LinearLayout.LayoutParams refreshParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        refreshParams.topMargin = dp(8);
        refresh.setLayoutParams(refreshParams);
        refresh.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                refreshSystem();
            }
        });
        maint.addView(refresh);

        Button themeBtn = actionButton(darkMode ? "Passer en mode clair" : "Passer en mode sombre", false);
        LinearLayout.LayoutParams themeParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        themeParams.topMargin = dp(8);
        themeBtn.setLayoutParams(themeParams);
        themeBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                darkMode = !darkMode;
                prefs.edit().putBoolean("dark_mode", darkMode).apply();
                themeBtn.setText(darkMode ? "Passer en mode clair" : "Passer en mode sombre");
                initColors();
                recreate();
            }
        });
        maint.addView(themeBtn);

        Button export = actionButton("Exporter un diagnostic", false);
        LinearLayout.LayoutParams exportParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        exportParams.topMargin = dp(8);
        export.setLayoutParams(exportParams);
        export.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                exportDiagnostic();
            }
        });
        maint.addView(export);

        tvSysStatus = label("Prêt.", 10.5f, COL_MUTED, false);
        LinearLayout.LayoutParams statusParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        statusParams.topMargin = dp(8);
        tvSysStatus.setLayoutParams(statusParams);
        maint.addView(tvSysStatus);

        TextView hint = label("Android n'expose ni corbeille ni cache système modifiable : "
                + "l'entretien se limite aux fichiers de l'application. Aucune de ces actions "
                + "n'accélère réellement le téléphone.", 10.5f, COL_MUTED, false);
        LinearLayout.LayoutParams hintParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hintParams.topMargin = dp(14);
        hint.setLayoutParams(hintParams);
        col.addView(hint);

        return col;
    }

    private LinearLayout buildPrivacyPanel() {
        LinearLayout col = column();

        col.addView(label("Ce que votre connexion révèle", 12, COL_TEXT, false));

        tvPrivIp = label("IP publique : --", 12, COL_ACCENT, false);
        tvPrivResolver = label("Résolveur DNS vu de l'extérieur : --", 12, COL_TEXT, false);
        tvPrivDns = label("DNS configurés : --", 10.5f, COL_MUTED, false);
        tvPrivV6 = label("IPv6 : --", 12, COL_TEXT, false);
        tvPrivProxy = label("Proxy : --", 12, COL_TEXT, false);
        tvVpnState = label("DNS chiffré : --", 12, COL_TEXT, false);
        for (TextView v : new TextView[]{tvPrivIp, tvPrivResolver, tvPrivDns, tvPrivV6,
                tvPrivProxy, tvVpnState}) {
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            params.topMargin = dp(6);
            v.setLayoutParams(params);
            col.addView(v);
        }

        Button diag = actionButton("Relancer le diagnostic", true);
        LinearLayout.LayoutParams diagParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        diagParams.topMargin = dp(12);
        diag.setLayoutParams(diagParams);
        diag.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                startDiagnostic();
            }
        });
        col.addView(diag);

        LinearLayout dns = section(col, "Changer de serveurs DNS");
        Button cf = actionButton("Cloudflare 1.1.1.1", true);
        Button q9 = actionButton("Quad9 9.9.9.9", false);
        Button auto = actionButton("Automatique (fournisseur)", false);
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        bp.topMargin = dp(8);
        cf.setLayoutParams(bp);
        q9.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38)));
        LinearLayout.LayoutParams autoParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        autoParams.topMargin = dp(8);
        auto.setLayoutParams(autoParams);
        cf.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                toggleVpn("cloudflare");
            }
        });
        q9.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                toggleVpn("quad9");
            }
        });
        auto.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                stopVpn();
            }
        });
        dns.addView(cf);
        dns.addView(q9);
        dns.addView(auto);

        tvPrivStatus = label("Seuls les serveurs DNS changent : le trafic passe toujours par votre "
                + "fournisseur, votre IP reste la même.", 10, COL_WARN, false);
        LinearLayout.LayoutParams stParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        stParams.topMargin = dp(8);
        tvPrivStatus.setLayoutParams(stParams);
        dns.addView(tvPrivStatus);

        LinearLayout block = section(col, "Blocage des publicités et traqueurs");
        btnBlock = actionButton("Désactiver le blocage", true);
        LinearLayout.LayoutParams blockParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        btnBlock.setLayoutParams(blockParams);
        btnBlock.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                boolean next = !DnsVpnService.blockAds;
                DnsVpnService.blockAds = next;
                prefs.edit().putBoolean("block_ads", next).apply();
                if (next) DnsVpnService.ensureBlocklist(MainActivity.this);
                refreshVpnState();
            }
        });
        block.addView(btnBlock);

        tvBlockStatus = label("--", 10, COL_MUTED, false);
        LinearLayout.LayoutParams blockStatusParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        blockStatusParams.topMargin = dp(8);
        tvBlockStatus.setLayoutParams(blockStatusParams);
        block.addView(tvBlockStatus);

        Button openLog = actionButton("Ouvrir le journal DNS", false);
        LinearLayout.LayoutParams openLogParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        openLogParams.topMargin = dp(8);
        openLog.setLayoutParams(openLogParams);
        openLog.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                startActivity(new Intent(MainActivity.this, DnsLogActivity.class));
            }
        });
        block.addView(openLog);

        Button openLists = actionButton("Gérer les listes de domaines", false);
        LinearLayout.LayoutParams openListsParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        openListsParams.topMargin = dp(8);
        openLists.setLayoutParams(openListsParams);
        openLists.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                startActivity(new Intent(MainActivity.this, DomainListsActivity.class));
            }
        });
        block.addView(openLists);

        LinearLayout gps = section(col, "Position simulée (GPS)");

        LinearLayout coords = new LinearLayout(this);
        coords.setOrientation(LinearLayout.HORIZONTAL);
        coords.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        etLat = coordinateField("48.8566");
        etLon = coordinateField("2.3522");
        LinearLayout latBox = new LinearLayout(this);
        latBox.setOrientation(LinearLayout.VERTICAL);
        latBox.setLayoutParams(new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        latBox.addView(label("Latitude", 9.5f, COL_MUTED, false));
        latBox.addView(etLat);

        LinearLayout lonBox = new LinearLayout(this);
        lonBox.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams lonParams = new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        lonParams.leftMargin = dp(10);
        lonBox.setLayoutParams(lonParams);
        lonBox.addView(label("Longitude", 9.5f, COL_MUTED, false));
        lonBox.addView(etLon);

        coords.addView(latBox);
        coords.addView(lonBox);
        gps.addView(coords);

        btnGps = actionButton("Activer la position simulée", true);
        LinearLayout.LayoutParams gpsParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        gpsParams.topMargin = dp(10);
        btnGps.setLayoutParams(gpsParams);
        btnGps.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                toggleMockGps();
            }
        });
        gps.addView(btnGps);

        tvGpsStatus = label("Nécessite que cette application soit choisie comme « application de "
                + "localisation fictive » dans les options développeur du téléphone.", 9.5f, COL_MUTED, false);
        LinearLayout.LayoutParams gpsStatusParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        gpsStatusParams.topMargin = dp(8);
        tvGpsStatus.setLayoutParams(gpsStatusParams);
        gps.addView(tvGpsStatus);

        Button devBtn = actionButton("Ouvrir options développeur", true);
        devBtn.setOnClickListener(v -> startActivity(
                new Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS)));
        gps.addView(devBtn);

        Button privateMode = actionButton("Mode privé renforcé", true);
        LinearLayout.LayoutParams pmParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        pmParams.topMargin = dp(14);
        privateMode.setLayoutParams(pmParams);
        privateMode.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                toggleVpn("cloudflare");
                tvVerdict.setText("Mode privé : DNS Cloudflare chiffré demandé. Lancez le test des fuites pour vérifier.");
                tvVerdict.setTextColor(COL_MUTED);
            }
        });
        col.addView(privateMode);

        Button leak = actionButton("Tester les fuites", false);
        LinearLayout.LayoutParams leakParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        leakParams.topMargin = dp(8);
        leak.setLayoutParams(leakParams);
        leak.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                runLeakTest();
            }
        });
        col.addView(leak);

        tvVerdict = label("Aucun test lancé. Le test vérifie l'IP publique, le DNS, IPv6 et WebRTC.",
                12, COL_MUTED, false);
        LinearLayout.LayoutParams verdictParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        verdictParams.topMargin = dp(10);
        tvVerdict.setLayoutParams(verdictParams);
        col.addView(tvVerdict);

        TextView limits = label("Outil local : il réduit l'exposition (DNS chiffré) mais ne rend pas "
                + "anonyme. Un VPN de confiance ou Tor reste indispensable pour masquer votre IP.",
                10, COL_MUTED, false);
        LinearLayout.LayoutParams limitsParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        limitsParams.topMargin = dp(10);
        limits.setLayoutParams(limitsParams);
        col.addView(limits);

        return col;
    }

    private LinearLayout section(LinearLayout parent, String title) {
        TextView label = label(title, 10.5f, COL_MUTED, false);
        LinearLayout.LayoutParams labelParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        labelParams.topMargin = dp(16);
        label.setLayoutParams(labelParams);
        parent.addView(label);

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackgroundColor(COL_PANEL);
        box.setPadding(dp(10), dp(10), dp(10), dp(10));
        LinearLayout.LayoutParams boxParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        boxParams.topMargin = dp(4);
        box.setLayoutParams(boxParams);
        parent.addView(box);
        return box;
    }

    private TextView label(String text, float size, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(size);
        view.setTextColor(color);
        if (bold) {
            view.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        }
        view.setLineSpacing(dp(2), 1f);
        return view;
    }

    private Button actionButton(String text, boolean accent) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
        button.setTextSize(11.5f);
        button.setTextColor(accent ? Color.WHITE : COL_TEXT);
        button.setBackgroundColor(accent ? COL_ACCENT : COL_PANEL);
        button.setPadding(dp(6), 0, dp(6), 0);
        button.setStateListAnimator(null);
        return button;
    }

    private int dp(float value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    // ------------------------------------------------------------- Mémoire

    private void refreshMemory() {
        try {
            ActivityManager manager = (ActivityManager) getSystemService(ACTIVITY_SERVICE);
            ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
            manager.getMemoryInfo(info);

            long total = info.totalMem;
            long free = info.availMem;
            long used = total - free;
            int percent = total > 0 ? (int) Math.round(used * 100.0 / total) : 0;

            tvPercent.setText(String.format(Locale.FRANCE, "%d %%", percent));
            tvMemLine.setText(String.format(Locale.FRANCE, "%s utilisés sur %s",
                    mb(used), gb(total)));
            tvUsed.setText("Utilisée : " + mb(used));
            tvFree.setText("Libre : " + mb(free));
            tvTotal.setText("Total : " + gb(total));
            tvCommit.setText("Seuil basse mémoire : " + mb(info.threshold));

            int color = percent >= 90 ? COL_WARN : (percent >= 70 ? COL_ACCENT : COL_OK);
            tvPercent.setTextColor(color);
            pbMem.setProgressTintList(ColorStateList.valueOf(color));
            pbMem.setProgress(percent);

            if (memGraph != null) memGraph.push(percent);

            Debug.MemoryInfo app = new Debug.MemoryInfo();
            Debug.getMemoryInfo(app);
            Runtime runtime = Runtime.getRuntime();
            long heapUsed = (runtime.totalMemory() - runtime.freeMemory()) / (1024 * 1024);
            long heapMax = runtime.maxMemory() / (1024 * 1024);
            tvAppMem.setText(String.format(Locale.FRANCE,
                    "Mémoire résidente (PSS) : %d Mo\nTas Java : %d / %d Mo\nProcessus : %d%s",
                    app.getTotalPss() / 1024, heapUsed, heapMax,
                    android.os.Process.myPid(), info.lowMemory ? "\nSystème en basse mémoire" : ""));

            tvMemStatus.setTextColor(COL_MUTED);
            if (tvMemStatus.getText().toString().startsWith("Prêt")) {
                tvMemStatus.setText("Actualisation automatique toutes les 2 s.");
            }
        } catch (Exception e) {
            tvMemStatus.setText("Lecture impossible : " + e.getMessage());
            tvMemStatus.setTextColor(COL_WARN);
        }
    }

    private void releaseMemory() {
        long before = usedMemoryBytes();
        deleteChildren(getCacheDir());
        deleteChildren(getExternalCacheDir());
        Runtime.getRuntime().gc();
        System.runFinalization();
        long after = usedMemoryBytes();
        long delta = Math.max(0, before - after) / (1024 * 1024);
        tvMemStatus.setTextColor(COL_OK);
        tvMemStatus.setText(String.format(Locale.FRANCE,
                "Cache vidé et mémoire rendue : environ %d Mo. Android peut la reprendre à tout moment.",
                delta));
        refreshMemory();
    }

    private long usedMemoryBytes() {
        try {
            ActivityManager manager = (ActivityManager) getSystemService(ACTIVITY_SERVICE);
            ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
            manager.getMemoryInfo(info);
            return info.totalMem - info.availMem;
        } catch (Exception e) {
            return 0;
        }
    }

    private void deleteChildren(File dir) {
        if (dir == null || !dir.exists()) return;
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File file : files) {
            if (file.isDirectory()) {
                deleteChildren(file);
            }
            file.delete();
        }
    }

    // ------------------------------------------------------------- Réseau

    private void refreshLocalNetwork() {
        StringBuilder ifaces = new StringBuilder();
        for (String line : localAddresses()) {
            ifaces.append(line).append("\n");
        }
        tvIfaces.setText(ifaces.length() == 0 ? "aucune interface active" : ifaces.toString().trim());

        StringBuilder dns = new StringBuilder();
        LinkProperties properties = activeLinkProperties();
        if (properties != null) {
            for (InetAddress server : properties.getDnsServers()) {
                dns.append(server.getHostAddress()).append("\n");
            }
        }
        tvDnsServers.setText(dns.length() == 0 ? "non exposés par le système" : dns.toString().trim());

        measureThroughput();
    }

    private void startDiagnostic() {
        tvNetStatus.setTextColor(COL_MUTED);
        tvNetStatus.setText("Diagnostic en cours...");
        if (currentTab == 3) {
            tvPrivIp.setText("IP publique : recherche...");
            tvPrivResolver.setText("Résolveur DNS vu de l'extérieur : recherche...");
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                final String ip = fetchPublicIp();
                final String detail = ip == null ? "" : fetchProvider(ip);
                final String resolver = fetchResolver();
                final String dnsList = dnsServersText();
                final String v6 = ipv6State();
                final String proxy = proxyState();
                final String type = activeNetworkType();
                ui.post(new Runnable() {
                    @Override
                    public void run() {
                        publicIp = ip;
                        tvPublicIp.setText(ip == null ? "indéterminée" : ip);
                        tvPublicDetail.setText(detail);
                        tvNetStatus.setText(type + " · diagnostic terminé");
                        tvPrivIp.setText("IP publique : " + (ip == null ? "indéterminée" : ip));
                        tvPrivResolver.setText("Résolveur DNS vu de l'extérieur : "
                                + (resolver == null ? "indéterminé" : resolver));
                        tvPrivDns.setText("DNS configurés : " + dnsList);
                        tvPrivV6.setText("IPv6 : " + v6);
                        tvPrivProxy.setText("Proxy : " + proxy);
                        refreshVpnState();
                    }
                });
            }
        }).start();
    }

    private void testConnection() {
        tvNetStatus.setTextColor(COL_MUTED);
        tvNetStatus.setText("Test en cours...");
        new Thread(new Runnable() {
            @Override
            public void run() {
                long start = SystemClock.elapsedRealtime();
                String result;
                int color;
                try {
                    httpGet("https://www.cloudflare.com/cdn-cgi/trace", null);
                    long ms = SystemClock.elapsedRealtime() - start;
                    result = "Connexion OK en " + ms + " ms";
                    color = COL_OK;
                } catch (Exception e) {
                    result = "Échec : " + e.getMessage();
                    color = COL_WARN;
                }
                final String text = result;
                final int col = color;
                ui.post(new Runnable() {
                    @Override
                    public void run() {
                        tvNetStatus.setTextColor(col);
                        tvNetStatus.setText(text);
                    }
                });
            }
        }).start();
    }

    private void copyToClipboard() {
        if (publicIp == null) {
            tvNetStatus.setTextColor(COL_WARN);
            tvNetStatus.setText("Aucune IP à copier : lancez d'abord Actualiser l'IP.");
            return;
        }
        ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        clipboard.setPrimaryClip(ClipData.newPlainText("IP publique", publicIp));
        tvNetStatus.setTextColor(COL_OK);
        tvNetStatus.setText("IP " + publicIp + " copiée.");
    }

    private String fetchPublicIp() {
        try {
            String body = httpGet("https://api.ipify.org?format=json", null);
            return firstGroup(body, "\"ip\"\\s*:\\s*\"([^\"]+)\"");
        } catch (Exception e) {
            return null;
        }
    }

    private String fetchProvider(String ip) {
        try {
            String body = httpGet("https://ipapi.co/" + ip + "/json/", null);
            String org = firstGroup(body, "\"org\"\\s*:\\s*\"([^\"]*)\"");
            String country = firstGroup(body, "\"country_name\"\\s*:\\s*\"([^\"]*)\"");
            return (org == null ? "inconnu" : org) + " · " + (country == null ? "inconnu" : country);
        } catch (Exception e) {
            return "fournisseur indisponible";
        }
    }

    private String fetchResolver() {
        try {
            String body = httpGet("https://edns.ip-api.com/json", null);
            Matcher matcher = Pattern.compile("\"dns\"\\s*:\\s*\\{[^}]*\"ip\"\\s*:\\s*\"([^\"]+)\"")
                    .matcher(body);
            if (matcher.find()) return matcher.group(1);
        } catch (Exception e) {
            return null;
        }
        return null;
    }

    private String dnsServersText() {
        LinkProperties properties = activeLinkProperties();
        if (properties == null) return "inconnus";
        List<String> servers = new ArrayList<String>();
        for (InetAddress address : properties.getDnsServers()) {
            servers.add(address.getHostAddress());
        }
        return servers.isEmpty() ? "aucun" : join(servers, ", ");
    }

    private String proxyState() {
        LinkProperties properties = activeLinkProperties();
        if (properties == null) return "inconnu";
        ProxyInfo proxy = properties.getHttpProxy();
        if (proxy == null) return "désactivé";
        return proxy.getHost() + ":" + proxy.getPort();
    }

    private LinkProperties activeLinkProperties() {
        try {
            ConnectivityManager manager = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            Network network = manager.getActiveNetwork();
            return network == null ? null : manager.getLinkProperties(network);
        } catch (Exception e) {
            return null;
        }
    }

    private String activeNetworkType() {
        try {
            ConnectivityManager manager = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (manager == null) return "inconnu";
            Network network = manager.getActiveNetwork();
            if (network == null) return "aucun réseau";
            NetworkCapabilities capabilities = manager.getNetworkCapabilities(network);
            if (capabilities == null) return "inconnu";
            List<String> kinds = new ArrayList<String>();
            if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) kinds.add("Wi-Fi");
            if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) kinds.add("mobile");
            if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) kinds.add("Ethernet");
            if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) kinds.add("VPN");
            if (kinds.isEmpty()) return "autre";
            return join(kinds, " + ");
        } catch (Exception e) {
            return "inconnu";
        }
    }

    private List<String> localAddresses() {
        List<String> result = new ArrayList<String>();
        try {
            for (NetworkInterface networkInterface : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!networkInterface.isUp() || networkInterface.isLoopback()) continue;
                for (InetAddress address : Collections.list(networkInterface.getInetAddresses())) {
                    if (address instanceof Inet4Address) {
                        result.add(networkInterface.getName() + " : " + address.getHostAddress());
                    }
                }
            }
        } catch (Exception e) {
            result.add("lecture impossible");
        }
        return result;
    }

    private String ipv6State() {
        int count = 0;
        try {
            for (NetworkInterface networkInterface : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!networkInterface.isUp() || networkInterface.isLoopback()) continue;
                for (InetAddress address : Collections.list(networkInterface.getInetAddresses())) {
                    if (address instanceof Inet6Address && !address.isLinkLocalAddress()) {
                        count++;
                    }
                }
            }
        } catch (Exception e) {
            return "inconnu";
        }
        return count == 0 ? "aucune adresse globale" : count + " adresse(s) globale(s)";
    }

    // --------------------------------------------------------- Système

    private void refreshSystem() {
        String cpu = Build.HARDWARE + " · " + Runtime.getRuntime().availableProcessors() + " cœurs";
        tvSysCpu.setText("Processeur : " + cpu);

        int maxKhz = cpuMaxFreqKHz();
        if (maxKhz > 0) {
            tvSysCpuDetail.setText("Fréquence CPU max : "
                    + String.format(Locale.FRANCE, "%.2f GHz", maxKhz / 1000000.0)
                    + " · " + Runtime.getRuntime().availableProcessors() + " cœurs");
        } else {
            tvSysCpuDetail.setText("Fréquence CPU : indisponible");
        }

        try {
            StatFs data = new StatFs(Environment.getDataDirectory().getPath());
            long free = data.getAvailableBytes();
            long total = data.getTotalBytes();
            tvSysDisk.setText("Stockage : " + gb(free) + " libres sur " + gb(total));
        } catch (Exception e) {
            tvSysDisk.setText("Stockage : indéterminé");
        }

        long uptime = SystemClock.elapsedRealtime();
        long hours = uptime / 3600000;
        long minutes = (uptime % 3600000) / 60000;
        tvSysUptime.setText("Démarrage : il y a " + hours + " h " + minutes + " min");

        tvSysOs.setText("Système : Android " + Build.VERSION.RELEASE + " (SDK "
                + Build.VERSION.SDK_INT + ") · " + Build.MANUFACTURER + " " + Build.MODEL);

        int level = batteryLevel();
        float batteryTemp = batteryTemperature();
        tvSysBattery.setTextColor(batteryTemp >= 40 ? COL_WARN : COL_TEXT);
        tvSysBattery.setText("Batterie : "
                + (level < 0 ? "niveau inconnu" : level + " %")
                + (batteryTemp < 0 ? " · température indisponible"
                        : String.format(Locale.FRANCE, " · %.1f °C", batteryTemp)));
        tvSysStatus.setTextColor(COL_MUTED);
        tvSysStatus.setText("Paquet : " + getPackageName());
    }

    private int batteryLevel() {
        Intent intent = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (intent == null) return -1;
        int level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
        int scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
        if (level < 0 || scale <= 0) return -1;
        return Math.round(level * 100f / scale);
    }

    private float batteryTemperature() {
        try {
            Intent intent = registerReceiver(null,
                    new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (intent == null) return -1f;
            int tenths = intent.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Integer.MIN_VALUE);
            if (tenths == Integer.MIN_VALUE) return -1f;
            return tenths / 10f;
        } catch (Exception e) {
            return -1f;
        }
    }

    private void measureThroughput() {
        new Thread(new Runnable() {
            @Override
            public void run() {
                final long[] rx1 = new long[1];
                final long[] tx1 = new long[1];
                if (!readNetCounters(rx1, tx1)) return;
                try {
                    Thread.sleep(1000);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                }
                final long[] rx2 = new long[1];
                final long[] tx2 = new long[1];
                if (!readNetCounters(rx2, tx2)) return;
                final double rxMbps = Math.max(0, (rx2[0] - rx1[0]) * 8.0 / (1024 * 1024));
                final double txMbps = Math.max(0, (tx2[0] - tx1[0]) * 8.0 / (1024 * 1024));
                ui.post(new Runnable() {
                    @Override
                    public void run() {
                        if (tvNetRx == null) return;
                        tvNetRx.setText(String.format(Locale.FRANCE, "Réception : %.2f Mb/s", rxMbps));
                        tvNetTx.setText(String.format(Locale.FRANCE, "Émission : %.2f Mb/s", txMbps));
                    }
                });
            }
        }).start();
    }

    private boolean readNetCounters(long[] rx, long[] tx) {
        // API principale : TrafficStats (compteurs noyau, lisible sans root).
        try {
            long r = android.net.TrafficStats.getTotalRxBytes();
            long t = android.net.TrafficStats.getTotalTxBytes();
            if (r >= 0 && t >= 0) {
                rx[0] = r;
                tx[0] = t;
                return true;
            }
        } catch (Exception ignored) {
        }
        // Repli : sysfs (certains appareils l'autorisent).
        try {
            File sys = new File("/sys/class/net");
            File[] ifaces = sys.listFiles();
            if (ifaces == null) return false;
            long totalRx = 0;
            long totalTx = 0;
            boolean any = false;
            for (File iface : ifaces) {
                String name = iface.getName();
                if (name.equals("lo")) continue;
                File rxFile = new File(iface, "statistics/rx_bytes");
                File txFile = new File(iface, "statistics/tx_bytes");
                if (!rxFile.exists() || !txFile.exists()) continue;
                totalRx += readLong(rxFile);
                totalTx += readLong(txFile);
                any = true;
            }
            if (!any) return false;
            rx[0] = totalRx;
            tx[0] = totalTx;
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private long readLong(File file) {
        BufferedReader reader = null;
        try {
            reader = new BufferedReader(new InputStreamReader(
                    new FileInputStream(file), "UTF-8"));
            String line = reader.readLine();
            return line == null ? 0 : Long.parseLong(line.trim());
        } catch (Exception e) {
            return 0;
        } finally {
            try {
                if (reader != null) reader.close();
            } catch (Exception ignored) {
            }
        }
    }

    private int cpuMaxFreqKHz() {
        try {
            File f = new File("/sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq");
            if (f.exists()) {
                long khz = readLong(f);
                if (khz > 0) return (int) khz;
            }
        } catch (Exception ignored) {
        }
        return 0;
    }

    private void clearCache() {
        long before = cacheSize(getCacheDir()) + cacheSize(getExternalCacheDir());
        deleteChildren(getCacheDir());
        deleteChildren(getExternalCacheDir());
        long after = cacheSize(getCacheDir()) + cacheSize(getExternalCacheDir());
        tvSysStatus.setTextColor(COL_OK);
        tvSysStatus.setText(String.format(Locale.FRANCE,
                "Fichiers temporaires supprimés : %s (restant %s).",
                mb(Math.max(0, before - after)), mb(after)));
    }

    private long cacheSize(File dir) {
        if (dir == null || !dir.exists()) return 0;
        long size = 0;
        File[] files = dir.listFiles();
        if (files == null) return 0;
        for (File file : files) {
            size += file.isDirectory() ? cacheSize(file) : file.length();
        }
        return size;
    }

    // ------------------------------------------------------ Confidentialité

    private interface WebRtcCallback {
        void onResult(List<String> candidates);
    }

    private void runLeakTest() {
        tvVerdict.setTextColor(COL_MUTED);
        tvVerdict.setText("Test en cours : IP, DNS, IPv6 et WebRTC...");

        final List<String> webRtcCandidates = new ArrayList<String>();
        final CountDownLatch webRtcLatch = new CountDownLatch(1);
        runWebRtcLeakTest(new WebRtcCallback() {
            @Override
            public void onResult(List<String> candidates) {
                synchronized (webRtcCandidates) {
                    webRtcCandidates.clear();
                    webRtcCandidates.addAll(candidates);
                }
                webRtcLatch.countDown();
            }
        });

        new Thread(new Runnable() {
            @Override
            public void run() {
                int score = 0;
                StringBuilder detail = new StringBuilder();

                boolean doh = dohReachable();
                if (doh) score++;
                detail.append(doh ? "DNS chiffré joignable" : "DNS chiffré injoignable");

                String ip = fetchPublicIp();
                detail.append(" · IP publique ").append(ip == null ? "indéterminée" : ip);

                String resolver = fetchResolver();
                boolean known = resolver != null && isKnownResolver(resolver);
                if (known) score++;
                detail.append(" · résolveur ")
                        .append(resolver == null ? "inconnu" : resolver)
                        .append(resolver == null ? "" : (known
                                ? " (fournisseur chiffré)" : " (fournisseur local)"));

                boolean protectedDns = DnsVpnService.running;
                if (protectedDns) score++;
                detail.append(" · DNS privé ").append(protectedDns ? "actif" : "inactif");

                String publicV6 = fetchPublicIpv6();
                List<String> v6Addresses = globalIpv6Addresses();
                boolean ipv6Safe = publicV6 == null && v6Addresses.isEmpty();
                if (ipv6Safe) score++;
                String ipv6Text;
                if (publicV6 != null) {
                    ipv6Text = "IPv6 : sortie directe détectée (" + publicV6 + ")";
                } else if (!v6Addresses.isEmpty()) {
                    String list = v6Addresses.size() > 3
                            ? join(v6Addresses.subList(0, 3), ", ") + "…"
                            : join(v6Addresses, ", ");
                    ipv6Text = "IPv6 : " + v6Addresses.size()
                            + " adresse(s) active(s), trafic hors tunnel possible ("
                            + list + ")";
                } else {
                    ipv6Text = "IPv6 : aucune adresse globale";
                }

                boolean webRtcDone;
                try {
                    webRtcDone = webRtcLatch.await(8, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    webRtcDone = false;
                    Thread.currentThread().interrupt();
                }

                List<String> webRtcSnapshot = new ArrayList<String>();
                synchronized (webRtcCandidates) {
                    webRtcSnapshot.addAll(webRtcCandidates);
                }
                boolean webRtcTested = !webRtcSnapshot.isEmpty();
                List<String> webRtcPublicIps = publicIpsFromIceCandidates(webRtcSnapshot);
                boolean webRtcLeak = !webRtcPublicIps.isEmpty();
                if (webRtcTested && !webRtcLeak) score++;
                String webRtcText;
                if (webRtcLeak) {
                    webRtcText = "WebRTC : IP publique détectée ("
                            + join(webRtcPublicIps, ", ") + ")";
                } else if (webRtcTested) {
                    webRtcText = "WebRTC : aucune IP publique dans les candidats ICE";
                } else {
                    webRtcText = "WebRTC : test incomplet (aucun candidat ICE collecté"
                            + (webRtcDone ? "" : ", délai dépassé") + ")";
                }

                boolean ipv6ConfirmedLeak = publicV6 != null;
                boolean ipv6Risk = !v6Addresses.isEmpty();
                boolean dnsLeak = resolver != null && !known;
                boolean dnsUnknown = resolver == null;
                boolean dnsInactive = !protectedDns;
                boolean webRtcIncomplete = !webRtcTested;
                boolean leakDetected = ipv6ConfirmedLeak || webRtcLeak;
                boolean warn = leakDetected || ipv6Risk || dnsLeak || dnsUnknown
                        || dnsInactive || webRtcIncomplete || !doh || score < 4;

                String headline;
                if (leakDetected) {
                    headline = "fuite détectée";
                } else if (ipv6Risk) {
                    headline = "risque de fuite IPv6";
                } else if (dnsLeak) {
                    headline = "résolveur DNS non chiffré";
                } else if (dnsUnknown) {
                    headline = "résolveur DNS indéterminé";
                } else if (dnsInactive) {
                    headline = "DNS privé inactif";
                } else if (webRtcIncomplete) {
                    headline = "test WebRTC incomplet";
                } else if (!doh) {
                    headline = "DNS chiffré injoignable";
                } else if (score < 4) {
                    headline = "protection incomplète";
                } else {
                    headline = "aucune fuite critique détectée";
                }

                String advice;
                if (leakDetected) {
                    advice = "Une fuite expose votre IP réelle : désactivez IPv6 ou utilisez un VPN complet.";
                } else if (ipv6Risk) {
                    advice = "Le tunnel ne protège que le DNS : le trafic IPv6 peut révéler votre IP.";
                } else if (webRtcIncomplete) {
                    advice = "WebRTC n'a pas pu être testé : vérifiez manuellement dans un navigateur.";
                } else if (dnsLeak || dnsUnknown || dnsInactive || !doh) {
                    advice = "Activez le DNS privé et vérifiez le résolveur DNS.";
                } else {
                    advice = "IP, DNS, IPv6 et WebRTC ne révèlent pas de fuite critique.";
                }

                final int result = score;
                final boolean warning = warn;
                final String text = detail.toString() + "\n" + ipv6Text + "\n" + webRtcText;
                final String headlineFinal = headline;
                final String adviceFinal = advice;
                final String ipFinal = ip;
                final String resolverFinal = resolver;
                final String v6Final = ipv6Text;

                ui.post(new Runnable() {
                    @Override
                    public void run() {
                        tvVerdict.setTextColor(warning ? COL_WARN : COL_OK);
                        tvVerdict.setText("Verdict : " + result + "/5 — " + headlineFinal
                                + "\n" + text + "\n" + adviceFinal);
                        if (ipFinal != null) {
                            publicIp = ipFinal;
                            tvPrivIp.setText("IP publique : " + ipFinal);
                        }
                        if (resolverFinal != null) {
                            tvPrivResolver.setText("Résolveur DNS vu de l'extérieur : "
                                    + resolverFinal);
                        }
                        tvPrivV6.setText(v6Final);
                    }
                });
            }
        }).start();
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void runWebRtcLeakTest(final WebRtcCallback callback) {
        ui.post(new Runnable() {
            @Override
            public void run() {
                final WebView view;
                try {
                    view = new WebView(MainActivity.this);
                } catch (Exception e) {
                    callback.onResult(new ArrayList<String>());
                    return;
                }
                final List<String> candidates = Collections.synchronizedList(
                        new ArrayList<String>());
                final boolean[] finished = new boolean[1];
                final Handler handler = new Handler(Looper.getMainLooper());
                final Runnable finish = new Runnable() {
                    @Override
                    public void run() {
                        if (finished[0]) return;
                        finished[0] = true;
                        List<String> snapshot;
                        synchronized (candidates) {
                            snapshot = new ArrayList<String>(candidates);
                        }
                        try {
                            view.destroy();
                        } catch (Exception ignored) {
                        }
                        callback.onResult(snapshot);
                    }
                };
                try {
                    view.getSettings().setJavaScriptEnabled(true);
                    view.resumeTimers();
                    view.addJavascriptInterface(new Object() {
                        @JavascriptInterface
                        public void candidate(String candidate) {
                            if (candidate != null && !candidate.isEmpty()) {
                                candidates.add(candidate);
                            }
                        }

                        @JavascriptInterface
                        public void done() {
                            handler.post(finish);
                        }
                    }, "LeakBridge");
                    view.loadDataWithBaseURL("https://localhost/", WEBRTC_HTML,
                            "text/html", "UTF-8", null);
                    handler.postDelayed(finish, 7000);
                } catch (Exception e) {
                    finish.run();
                }
            }
        });
    }

    private String fetchPublicIpv6() {
        try {
            String body = httpGet("https://v6.ident.me", null).trim();
            if (body.contains(":") && body.length() < 64 && ipFromToken(body) != null) {
                return body;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private List<String> globalIpv6Addresses() {
        List<String> result = new ArrayList<String>();
        try {
            for (NetworkInterface networkInterface : Collections.list(
                    NetworkInterface.getNetworkInterfaces())) {
                if (!networkInterface.isUp() || networkInterface.isLoopback()) continue;
                String name = networkInterface.getName();
                if (name.startsWith("tun") || name.startsWith("utun")
                        || name.startsWith("ppp") || name.startsWith("vpn")) continue;
                for (InetAddress address : Collections.list(
                        networkInterface.getInetAddresses())) {
                    if (address instanceof Inet6Address
                            && !address.isLinkLocalAddress()
                            && !address.isLoopbackAddress()
                            && !address.isAnyLocalAddress()) {
                        result.add(name + " : " + address.getHostAddress());
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return result;
    }

    private List<String> publicIpsFromIceCandidates(List<String> candidates) {
        List<String> result = new ArrayList<String>();
        for (String candidate : candidates) {
            if (candidate == null) continue;
            for (String token : candidate.split("\\s+")) {
                String ip = ipFromToken(token);
                if (ip == null || isPrivateOrLocalIp(ip)) continue;
                if (!result.contains(ip)) result.add(ip);
            }
        }
        return result;
    }

    private String ipFromToken(String token) {
        if (token == null) return null;
        String value = token.trim();
        if (value.startsWith("[") && value.endsWith("]") && value.length() > 2) {
            value = value.substring(1, value.length() - 1);
        }
        int zone = value.indexOf('%');
        if (zone > 0) value = value.substring(0, zone);
        if (value.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return value;
        if (value.contains(":") && value.matches("[0-9a-fA-F:]+")) return value;
        return null;
    }

    private boolean isPrivateOrLocalIp(String value) {
        try {
            InetAddress address = InetAddress.getByName(value);
            if (address.isAnyLocalAddress() || address.isLoopbackAddress()
                    || address.isLinkLocalAddress() || address.isSiteLocalAddress()
                    || address.isMulticastAddress()) {
                return true;
            }
            if (address instanceof Inet4Address) {
                String host = address.getHostAddress();
                if (host.startsWith("100.")) {
                    String[] parts = host.split("\\.");
                    if (parts.length > 1) {
                        int second = Integer.parseInt(parts[1]);
                        if (second >= 64 && second <= 127) return true;
                    }
                }
            }
            if (address instanceof Inet6Address) {
                String host = address.getHostAddress().toLowerCase(Locale.ROOT);
                if (host.startsWith("fc") || host.startsWith("fd")) return true;
            }
            return false;
        } catch (Exception e) {
            return true;
        }
    }

    private boolean dohReachable() {
        try {
            httpGet("https://cloudflare-dns.com/dns-query?name=example.com&type=A",
                    "application/dns-json");
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private boolean isKnownResolver(String ip) {
        return ip.startsWith("162.159.") || ip.startsWith("172.64.")
                || ip.startsWith("1.1.1.") || ip.startsWith("1.0.0.")
                || ip.startsWith("9.9.9.") || ip.startsWith("149.112.")
                || ip.startsWith("8.8.8.") || ip.startsWith("8.8.4.")
                || ip.startsWith("208.67.")
                || ip.startsWith("2606:4700:4700:")
                || ip.startsWith("2620:fe::")
                || ip.startsWith("2001:4860:4860::")
                || ip.startsWith("2620:0:ccc::")
                || ip.startsWith("2620:0:ccd::");
    }

    // ------------------------------------------------------------- VPN

    private void toggleVpn(String provider) {
        selectedProvider = provider;
        prefs.edit().putString("provider", provider).apply();
        if (DnsVpnService.running) {
            if (provider.equals(DnsVpnService.provider)) {
                stopVpn();
                return;
            }
            stopVpn();
        }
        Intent prepare = VpnService.prepare(this);
        pendingProvider = provider;
        if (prepare != null) {
            startActivityForResult(prepare, REQ_VPN);
        } else {
            startVpnService(provider);
        }
    }

    private String pendingProvider = "cloudflare";

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_VPN) {
            if (resultCode == RESULT_OK) {
                startVpnService(pendingProvider);
            } else {
                tvPrivStatus.setTextColor(COL_WARN);
                tvPrivStatus.setText("Autorisation VPN refusée : le DNS système reste inchangé.");
            }
        }
    }

    private void startVpnService(String provider) {
        DnsVpnService.startService(this, DnsVpnService.startIntent(this, provider));
        tvPrivStatus.setTextColor(COL_MUTED);
        tvPrivStatus.setText("Activation du DNS chiffré...");
        ui.postDelayed(new Runnable() {
            @Override
            public void run() {
                refreshVpnState();
            }
        }, 1500);
    }

    private void stopVpn() {
        startService(DnsVpnService.stopIntent(this));
        tvPrivStatus.setTextColor(COL_MUTED);
        tvPrivStatus.setText("DNS privé arrêté : retour au résolveur du fournisseur.");
        ui.postDelayed(new Runnable() {
            @Override
            public void run() {
                refreshVpnState();
            }
        }, 1200);
    }

    private EditText coordinateField(String value) {
        EditText field = new EditText(this);
        field.setText(value);
        field.setTextSize(12);
        field.setTextColor(COL_TEXT);
        field.setBackgroundColor(COL_BG);
        field.setPadding(dp(8), dp(6), dp(8), dp(6));
        field.setInputType(InputType.TYPE_CLASS_NUMBER
                | InputType.TYPE_NUMBER_FLAG_DECIMAL
                | InputType.TYPE_NUMBER_FLAG_SIGNED);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(4);
        field.setLayoutParams(params);
        return field;
    }

    private void toggleMockGps() {
        if (MockLocationService.running) {
            startService(new Intent(this, MockLocationService.class)
                    .setAction(MockLocationService.ACTION_STOP));
            ui.postDelayed(new Runnable() {
                @Override
                public void run() {
                    updateGpsStatus();
                }
            }, 800);
            return;
        }
        if (checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.ACCESS_FINE_LOCATION}, 2003);
            return;
        }
        startMockGps();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 2003) {
            if (grantResults.length > 0
                    && grantResults[0] == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                startMockGps();
            } else {
                tvGpsStatus.setTextColor(COL_WARN);
                tvGpsStatus.setText("Permission de localisation refusée : la position simulée "
                        + "ne peut pas démarrer.");
            }
        }
    }

    private void startMockGps() {
        double lat = parseCoordinate(etLat, 48.8566);
        double lon = parseCoordinate(etLon, 2.3522);
        Intent intent = new Intent(this, MockLocationService.class);
        intent.setAction(MockLocationService.ACTION_START);
        intent.putExtra(MockLocationService.EXTRA_LAT, lat);
        intent.putExtra(MockLocationService.EXTRA_LON, lon);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(intent);
        } else {
            startService(intent);
        }
        tvGpsStatus.setTextColor(COL_MUTED);
        tvGpsStatus.setText("Démarrage de la position simulée...");
        ui.postDelayed(new Runnable() {
            @Override
            public void run() {
                updateGpsStatus();
            }
        }, 1500);
    }

    private double parseCoordinate(EditText field, double fallback) {
        try {
            return Double.parseDouble(field.getText().toString().replace(',', '.').trim());
        } catch (Exception e) {
            return fallback;
        }
    }

    private void updateGpsStatus() {
        if (tvGpsStatus == null) return;
        boolean running = MockLocationService.running;
        btnGps.setText(running ? "Arrêter la position simulée" : "Activer la position simulée");
        btnGps.setBackgroundColor(running ? COL_PANEL : COL_ACCENT);
        if (running) {
            tvGpsStatus.setTextColor(COL_OK);
            tvGpsStatus.setText("Position simulée active : "
                    + String.format(Locale.FRANCE, "%.5f, %.5f",
                    MockLocationService.latitude, MockLocationService.longitude)
                    + " (fournisseur GPS)");
        } else if (MockLocationService.lastError != null) {
            tvGpsStatus.setTextColor(COL_WARN);
            tvGpsStatus.setText(MockLocationService.lastError);
        }
    }

    private void refreshVpnState() {
        boolean running = DnsVpnService.running;
        String text = running
                ? "DNS privé actif · " + DnsVpnService.providerLabel() + " · "
                + DnsVpnService.queryCount + " requête(s)"
                : "DNS privé : arrêté";
        if (DnsVpnService.lastError != null) {
            text += " · " + DnsVpnService.lastError;
        }
        if (tvVpnState != null) {
            tvVpnState.setText("DNS chiffré : " + (running ? "actif (" + DnsVpnService.providerLabel() + ")" : "arrêté"));
            tvVpnState.setTextColor(running ? COL_OK : COL_TEXT);
        }
        if (tvVpnStateNet != null) {
            String netText = text;
            if (running && DnsVpnService.blockAds) {
                netText += " · " + DnsVpnService.blockedCount + " bloquée(s)";
            }
            tvVpnStateNet.setText(netText);
            tvVpnStateNet.setTextColor(running ? COL_OK : COL_TEXT);
        }
        updateHomeStatus();
        updateGpsStatus();
        if (btnBlock != null) {
            boolean on = DnsVpnService.blockAds;
            btnBlock.setText(on ? "Désactiver le blocage" : "Activer le blocage");
            btnBlock.setBackgroundColor(on ? COL_OK : COL_ACCENT);
            tvBlockStatus.setTextColor(on ? COL_OK : COL_MUTED);
            tvBlockStatus.setText(on
                    ? DnsVpnService.blockedCount + " requête(s) bloquée(s) · "
                    + DnsVpnService.blocklistSize() + " domaines dans la liste"
                    + (running ? "" : " · actif dès l'activation du DNS privé")
                    : "Blocage désactivé : toutes les requêtes sont transmises.");
        }
        if (tvPrivStatus != null) {
            if (running && !tvPrivStatus.getText().toString().startsWith("DNS chiffré actif")) {
                tvPrivStatus.setTextColor(COL_OK);
                tvPrivStatus.setText("DNS chiffré actif : requêtes en HTTPS vers "
                        + DnsVpnService.providerLabel() + ". Le reste du trafic n'est pas routé.");
            } else if (!running && lastVpnRunning) {
                tvPrivStatus.setTextColor(COL_MUTED);
                tvPrivStatus.setText("DNS privé arrêté : retour au résolveur du fournisseur.");
            }
        }
        lastVpnRunning = running;
    }

    private boolean lastVpnRunning = false;

    // ------------------------------------------------------------ Réseau

    private String join(List<String> values, String separator) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < values.size(); i++) {
            if (i > 0) sb.append(separator);
            sb.append(values.get(i));
        }
        return sb.toString();
    }

    private String firstGroup(String input, String regex) {
        Matcher matcher = Pattern.compile(regex).matcher(input);
        if (matcher.find()) return matcher.group(1);
        return null;
    }

    private String mb(long bytes) {
        return String.format(Locale.FRANCE, "%d Mo", bytes / (1024 * 1024));
    }

    private String gb(long bytes) {
        return String.format(Locale.FRANCE, "%.1f Go", bytes / (1024.0 * 1024.0 * 1024.0));
    }

    private String httpGet(String address, String accept) throws Exception {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(address).openConnection();
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(8000);
            connection.setRequestProperty("User-Agent", "OutilMemoire/1.1");
            if (accept != null) connection.setRequestProperty("Accept", accept);
            int code = connection.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new Exception("HTTP " + code);
            }
            BufferedReader reader = new BufferedReader(
                    new InputStreamReader(connection.getInputStream(), "UTF-8"));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line);
            }
            reader.close();
            return sb.toString();
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private void exportDiagnostic() {
        StringBuilder sb = new StringBuilder();
        ActivityManager am = (ActivityManager) getSystemService(ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
        am.getMemoryInfo(mi);
        long total = mi.totalMem;
        long free = mi.availMem;
        int percent = total > 0 ? (int) Math.round((total - free) * 100.0 / total) : 0;

        sb.append("Diagnostic Outil Memoire & Reseau\n");
        sb.append("Date : ")
                .append(java.text.DateFormat.getDateTimeInstance().format(new java.util.Date()))
                .append('\n');
        sb.append("Modele : ").append(Build.MANUFACTURER).append(' ').append(Build.MODEL)
                .append(" · Android ").append(Build.VERSION.RELEASE)
                .append(" (SDK ").append(Build.VERSION.SDK_INT).append(")\n");
        sb.append("Memoire : ").append(mb(total - free)).append(" utilises sur ").append(gb(total))
                .append(" (").append(percent).append(" %)\n");
        try {
            StatFs st = new StatFs(Environment.getDataDirectory().getPath());
            sb.append("Stockage : ").append(gb(st.getAvailableBytes())).append(" libres sur ")
                    .append(gb(st.getTotalBytes())).append('\n');
        } catch (Exception ignored) {
        }
        int level = batteryLevel();
        float temp = batteryTemperature();
        sb.append("Batterie : ").append(level < 0 ? "niveau inconnu" : level + " %");
        if (temp >= 0) sb.append(String.format(Locale.FRANCE, " · %.1f °C", temp));
        sb.append('\n');
        sb.append("IP publique : ").append(publicIp == null ? "indeterminee" : publicIp).append('\n');
        sb.append("DNS prive : ").append(DnsVpnService.running
                ? "actif (" + DnsVpnService.providerLabel() + ")" : "arrete").append('\n');
        sb.append("Blocage pub : ").append(DnsVpnService.blockAds ? "actif" : "desactive")
                .append(" · ").append(DnsVpnService.blockedCount).append(" bloquees\n");
        try {
            ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            clipboard.setPrimaryClip(ClipData.newPlainText("diagnostic", sb.toString()));
            tvSysStatus.setTextColor(COL_OK);
            tvSysStatus.setText("Diagnostic copie dans le presse-papiers.");
        } catch (Exception e) {
            tvSysStatus.setTextColor(COL_WARN);
            tvSysStatus.setText("Echec de la copie : " + e.getMessage());
        }
        try {
            Intent share = new Intent(Intent.ACTION_SEND);
            share.setType("text/plain");
            share.putExtra(Intent.EXTRA_SUBJECT, "Diagnostic Outil Memoire & Reseau");
            share.putExtra(Intent.EXTRA_TEXT, sb.toString());
            startActivity(Intent.createChooser(share, "Partager le diagnostic"));
        } catch (Exception ignored) {
        }
    }

    /** Graphique en aires de l'historique d'utilisation memoire (60 echantillons). */
    private class MemoryGraphView extends View {
        private final int[] history = new int[60];
        private int count = 0;
        private final Paint linePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);

        MemoryGraphView(Context context) {
            super(context);
            linePaint.setColor(COL_ACCENT);
            linePaint.setStyle(Paint.Style.STROKE);
            linePaint.setStrokeWidth(dp(2));
            linePaint.setStrokeCap(Paint.Cap.ROUND);
            linePaint.setStrokeJoin(Paint.Join.ROUND);
            fillPaint.setColor(COL_ACCENT);
            fillPaint.setAlpha(60);
            textPaint.setColor(COL_MUTED);
            textPaint.setTextSize(dp(8));
        }

        void push(int percent) {
            if (count < history.length) {
                history[count++] = percent;
            } else {
                System.arraycopy(history, 1, history, 0, history.length - 1);
                history[history.length - 1] = percent;
            }
            invalidate();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            int w = getWidth();
            int h = getHeight();
            canvas.drawColor(COL_PANEL);
            if (count == 0) {
                canvas.drawText("Historique memoire (60 s)", dp(6), dp(14), textPaint);
                return;
            }
            float stepX = count > 1 ? (w - dp(4)) / (float) (history.length - 1) : 0f;
            Path path = new Path();
            float lastX = 0f;
            float firstX = 0f;
            for (int i = 0; i < count; i++) {
                float x = w - dp(2) - (count - 1 - i) * stepX;
                float y = h - dp(2) - (history[i] / 100f) * (h - dp(4));
                if (i == 0) {
                    path.moveTo(x, y);
                    firstX = x;
                } else {
                    path.lineTo(x, y);
                }
                lastX = x;
            }
            Path fill = new Path(path);
            fill.lineTo(lastX, h);
            fill.lineTo(firstX, h);
            fill.close();
            canvas.drawPath(fill, fillPaint);
            canvas.drawPath(path, linePaint);
            canvas.drawText("100%", dp(4), dp(10), textPaint);
            canvas.drawText("0%", dp(4), h - dp(4), textPaint);
        }
    }
}
