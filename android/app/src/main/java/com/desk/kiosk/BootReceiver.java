package com.desk.kiosk;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.provider.Settings;

/** 기기가 켜지거나 앱이 업데이트되면 다시 화면 띄우기 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        keepWifiAdb(ctx);
        Intent i = new Intent(ctx, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { ctx.startActivity(i); } catch (Exception ignored) { }
    }

    /** 안드로이드는 재부팅하면 무선 디버깅을 끔 → 개발자 옵션의 USB 디버깅이 켜져 있을 때만 다시 켬
     *  (페어링한 컴퓨터만 접속 가능 · WRITE_SECURE_SETTINGS를 adb로 준 기기에서만 동작) */
    static void keepWifiAdb(Context ctx) {
        try {
            android.content.ContentResolver cr = ctx.getContentResolver();
            if (Settings.Global.getInt(cr, Settings.Global.ADB_ENABLED, 0) == 1 && Settings.Global.getInt(cr, "adb_wifi_enabled", 0) == 0)
                Settings.Global.putInt(cr, "adb_wifi_enabled", 1);
        } catch (Exception ignored) { }
    }
}
