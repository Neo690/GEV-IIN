package com.outil.memoire;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.location.Location;
import android.location.LocationManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.SystemClock;

/**
 * Injecte une position fictive dans le fournisseur GPS de test d'Android.
 * Necessite que l'application soit choisie comme « application de localisation fictive »
 * dans les options de developpement du telephone.
 */
public class MockLocationService extends Service {

    public static final String ACTION_START = "com.outil.memoire.action.GPS_START";
    public static final String ACTION_STOP = "com.outil.memoire.action.GPS_STOP";
    public static final String EXTRA_LAT = "lat";
    public static final String EXTRA_LON = "lon";

    public static volatile boolean running = false;
    public static volatile double latitude = 48.8566;
    public static volatile double longitude = 2.3522;
    public static volatile String lastError = null;

    private static final String CHANNEL = "gps_simule";
    private static final int NOTIFICATION_ID = 43;
    private static final String PROVIDER = LocationManager.GPS_PROVIDER;

    private LocationManager manager;
    private Handler handler;
    private Runnable ticker;
    private boolean providerAdded = false;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? ACTION_START : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            shutdown();
            return START_NOT_STICKY;
        }
        latitude = intent == null ? latitude : intent.getDoubleExtra(EXTRA_LAT, latitude);
        longitude = intent == null ? longitude : intent.getDoubleExtra(EXTRA_LON, longitude);
        start();
        return START_STICKY;
    }

    @SuppressWarnings("deprecation")
    private void start() {
        lastError = null;
        startForeground(NOTIFICATION_ID, buildNotification());

        manager = (LocationManager) getSystemService(LOCATION_SERVICE);
        if (manager == null) {
            lastError = "Service de localisation indisponible";
            stopSelf();
            return;
        }

        try {
            if (!providerAdded) {
                try {
                    manager.addTestProvider(PROVIDER, false, false, false, false,
                            true, true, true, 1, 1);
                } catch (IllegalArgumentException alreadyThere) {
                    // le fournisseur de test existe deja
                }
                providerAdded = true;
            }
            manager.setTestProviderEnabled(PROVIDER, true);
            push();
            handler = new Handler();
            ticker = new Runnable() {
                @Override
                public void run() {
                    push();
                    if (handler != null) handler.postDelayed(this, 1000);
                }
            };
            handler.postDelayed(ticker, 1000);
            running = true;
        } catch (SecurityException e) {
            lastError = "Autorisez « Outil Mémoire » comme application de localisation fictive "
                    + "dans les options développeur du téléphone.";
            stopSelf();
        } catch (Exception e) {
            lastError = "Position simulée impossible : " + e.getMessage();
            stopSelf();
        }
    }

    @SuppressWarnings("deprecation")
    private void push() {
        try {
            Location location = new Location(PROVIDER);
            location.setLatitude(latitude);
            location.setLongitude(longitude);
            location.setAltitude(35);
            location.setAccuracy(5f);
            location.setSpeed(0f);
            location.setBearing(0f);
            location.setTime(System.currentTimeMillis());
            location.setElapsedRealtimeNanos(SystemClock.elapsedRealtimeNanos());
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                location.setVerticalAccuracyMeters(5f);
                location.setSpeedAccuracyMetersPerSecond(0.5f);
                location.setBearingAccuracyDegrees(1f);
            }
            manager.setTestProviderLocation(PROVIDER, location);
        } catch (Exception e) {
            lastError = "Injection GPS : " + e.getMessage();
        }
    }

    private Notification buildNotification() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager notifications = getSystemService(NotificationManager.class);
            if (notifications != null) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL, "Position simulée", NotificationManager.IMPORTANCE_LOW);
                channel.setShowBadge(false);
                notifications.createNotificationChannel(channel);
            }
        }

        PendingIntent open = PendingIntent.getActivity(this, 0,
                new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);

        Intent stopIntent = new Intent(this, MockLocationService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(this, 2, stopIntent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        Notification.Action stopAction = new Notification.Action.Builder(
                android.graphics.drawable.Icon.createWithResource(this, R.drawable.ic_dns_notification),
                "Arrêter", stopPending).build();

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL)
                : new Notification.Builder(this);

        return builder
                .setContentTitle("Position simulée active")
                .setContentText(String.format(java.util.Locale.FRANCE, "%.5f, %.5f", latitude, longitude))
                .setSmallIcon(R.drawable.ic_dns_notification)
                .setOngoing(true)
                .setContentIntent(open)
                .addAction(stopAction)
                .build();
    }

    @SuppressWarnings("deprecation")
    private void shutdown() {
        running = false;
        if (handler != null) {
            handler.removeCallbacksAndMessages(null);
            handler = null;
        }
        try {
            if (manager != null && providerAdded) {
                manager.setTestProviderEnabled(PROVIDER, false);
                manager.removeTestProvider(PROVIDER);
            }
        } catch (Exception ignored) {
        }
        providerAdded = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
        stopSelf();
    }

    @Override
    public void onDestroy() {
        shutdown();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
