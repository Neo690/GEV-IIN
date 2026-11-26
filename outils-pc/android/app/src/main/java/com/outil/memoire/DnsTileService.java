package com.outil.memoire;

import android.content.ComponentName;
import android.content.Context;
import android.graphics.drawable.Icon;
import android.net.VpnService;
import android.os.Handler;
import android.os.Looper;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

public class DnsTileService extends TileService {

    public static void refresh(Context context) {
        requestListeningState(context, new ComponentName(context, DnsTileService.class));
    }

    @Override
    public void onStartListening() {
        super.onStartListening();
        updateTile();
    }

    @Override
    public void onClick() {
        super.onClick();
        if (DnsVpnService.running) {
            startService(DnsVpnService.stopIntent(this));
        } else {
            if (VpnService.prepare(this) != null) {
                startActivityAndCollapse(DnsVpnService.permissionIntent(this));
                return;
            }
            DnsVpnService.startService(this, DnsVpnService.startIntent(this));
        }
        refreshSoon();
    }

    private void refreshSoon() {
        new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {
            @Override
            public void run() {
                updateTile();
            }
        }, 800);
    }

    private void updateTile() {
        Tile tile = getQsTile();
        if (tile == null) return;
        if (DnsVpnService.running) {
            tile.setState(Tile.STATE_ACTIVE);
            tile.setLabel("DNS privé · Actif");
        } else {
            tile.setState(Tile.STATE_INACTIVE);
            tile.setLabel("DNS privé · Arrêté");
        }
        tile.setIcon(Icon.createWithResource(this, R.drawable.ic_dns_notification));
        tile.updateTile();
    }
}
