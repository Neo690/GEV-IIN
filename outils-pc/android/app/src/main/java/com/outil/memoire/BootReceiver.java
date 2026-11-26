package com.outil.memoire;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class BootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            return;
        }
        boolean autoStart = context.getSharedPreferences("outil", Context.MODE_PRIVATE)
                .getBoolean("dns_auto_start", false);
        if (!autoStart) return;

        try {
            DnsVpnService.startService(context, DnsVpnService.restoreIntent(context));
        } catch (Exception ignored) {
        }
    }
}
