package com.outil.memoire;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.VpnService;
import android.widget.RemoteViews;

public class DnsWidgetProvider extends AppWidgetProvider {

    private static final int COL_BG = Color.rgb(32, 35, 41);
    private static final int COL_ACCENT = Color.rgb(64, 158, 255);
    private static final int COL_TEXT = Color.rgb(232, 234, 238);
    private static final int COL_OK = Color.rgb(78, 201, 120);
    private static final int COL_WARN = Color.rgb(255, 138, 61);

    public static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName provider = new ComponentName(context, DnsWidgetProvider.class);
        int[] ids = manager.getAppWidgetIds(provider);
        for (int id : ids) {
            manager.updateAppWidget(id, buildViews(context));
        }
    }

    private static RemoteViews buildViews(Context context) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_dns);

        boolean running = DnsVpnService.running;
        views.setTextViewText(R.id.widget_status, running ? "● DNS privé actif" : "○ DNS privé arrêté");
        views.setTextColor(R.id.widget_status, running ? COL_OK : COL_WARN);
        views.setTextViewText(R.id.widget_detail, running
                ? DnsVpnService.providerLabel() + " · " + DnsVpnService.queryCount
                + " req · " + DnsVpnService.blockedCount + " bloquées"
                : "Touchez pour activer le DNS chiffré");

        views.setTextViewText(R.id.widget_toggle, running ? "Couper" : "Activer");
        views.setTextColor(R.id.widget_toggle, running ? COL_TEXT : Color.WHITE);
        views.setInt(R.id.widget_toggle, "setBackgroundColor", running ? COL_BG : COL_ACCENT);
        views.setOnClickPendingIntent(R.id.widget_toggle, togglePending(context, running));

        Intent app = new Intent(context, MainActivity.class);
        app.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent open = PendingIntent.getActivity(context, 10, app,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        views.setOnClickPendingIntent(R.id.widget_root, open);

        return views;
    }

    private static PendingIntent togglePending(Context context, boolean running) {
        if (running) return DnsVpnService.stopPendingIntent(context, 1);
        if (VpnService.prepare(context) != null) {
            return DnsVpnService.permissionPendingIntent(context, 2);
        }
        return DnsVpnService.startPendingIntent(context, 0);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        updateAll(context);
    }

    @Override
    public void onEnabled(Context context) {
        updateAll(context);
    }
}
