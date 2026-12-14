package com.outil.memoire

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Widget d'écran d'accueil : affiche le dernier relevé de History
 * (RAM, latence, débit) et l'heure de ce relevé.
 * Aucune mesure n'est lancée en arrière-plan : le widget montre la dernière valeur connue.
 */
class WidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        val views = build(context)
        appWidgetIds.forEach { id -> appWidgetManager.updateAppWidget(id, views) }
    }

    companion object {

        /** Rafraîchit tous les widgets présents sur l'écran d'accueil. */
        fun update(context: Context) {
            try {
                val manager = AppWidgetManager.getInstance(context) ?: return
                val ids = manager.getAppWidgetIds(ComponentName(context, WidgetProvider::class.java))
                if (ids == null || ids.isEmpty()) return
                val views = build(context)
                ids.forEach { id -> manager.updateAppWidget(id, views) }
            } catch (e: Exception) {
                // Pas de widget, ou interface indisponible : rien à mettre à jour.
            }
        }

        private fun build(context: Context): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.widget_metrics)
            val last = try {
                History.load(context).lastOrNull()
            } catch (e: Exception) {
                null
            }

            views.setTextViewText(
                R.id.widget_ram,
                if (last != null && last.ram > 0.0) String.format(Locale.FRANCE, "RAM %.1f %%", last.ram) else "RAM —"
            )
            views.setTextViewText(
                R.id.widget_latency,
                if (last != null && last.latency > 0L) "Latence ${last.latency} ms" else "Latence —"
            )
            views.setTextViewText(
                R.id.widget_down,
                if (last != null && last.down > 0.0) String.format(Locale.FRANCE, "Débit %.1f Mb/s", last.down) else "Débit —"
            )
            views.setTextViewText(
                R.id.widget_time,
                if (last != null) {
                    "Dernier relevé " + SimpleDateFormat("HH:mm", Locale.FRANCE).format(Date(last.ts))
                } else {
                    "Aucun relevé"
                }
            )

            try {
                val intent = Intent(context, MainActivity::class.java)
                val pending = PendingIntent.getActivity(
                    context,
                    0,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                views.setOnClickPendingIntent(R.id.widget_root, pending)
            } catch (e: Exception) {
                // Le widget reste lisible même sans action de clic.
            }
            return views
        }
    }
}
