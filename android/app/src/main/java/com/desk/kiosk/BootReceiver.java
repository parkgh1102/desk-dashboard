package com.desk.kiosk;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** 기기가 켜지거나 앱이 업데이트되면 다시 화면 띄우기 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        Intent i = new Intent(ctx, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { ctx.startActivity(i); } catch (Exception ignored) { }
    }
}
