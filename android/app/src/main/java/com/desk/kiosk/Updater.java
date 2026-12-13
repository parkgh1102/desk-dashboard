package com.desk.kiosk;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * 무선 자동 업데이트: GitHub 릴리스의 version.json 을 보고 새 버전이면 APK를 받아 설치.
 * - 이 앱이 '기기 소유자'면 묻지 않고 조용히 설치
 * - 아니면 안드로이드 설치 확인 화면이 뜸 (이 앱에 '알 수 없는 앱 설치' 허용 필요)
 */
public class Updater {
    static final String BASE = "https://github.com/parkgh1102/desk-dashboard/releases/latest/download/";
    static volatile boolean busy = false;

    static void scheduleCheck(final Activity a, final boolean manual) {
        new Handler(Looper.getMainLooper()).postDelayed(() -> check(a, manual), 60_000);
    }

    static void check(final Activity a, final boolean manual) {
        if (busy) { if (manual) toast(a, "이미 업데이트 확인 중이에요"); return; }
        busy = true;
        if (manual) toast(a, "업데이트 확인 중…");
        new Thread(() -> {
            try {
                JSONObject v = new JSONObject(new String(get(BASE + "version.json"), "UTF-8"));
                int code = v.getInt("versionCode");
                if (code <= BuildConfig.VERSION_CODE) {
                    if (manual) toast(a, "최신 버전이에요 (v" + BuildConfig.VERSION_NAME + ")");
                    return;
                }
                toast(a, "새 버전 v" + v.optString("versionName") + " 받는 중…");
                byte[] apk = get(BASE + "desk-kiosk.apk");
                install(a, apk);
            } catch (Exception e) {
                if (manual) toast(a, "업데이트 확인 실패: " + e.getMessage());
            } finally {
                busy = false;
            }
        }).start();
    }

    static byte[] get(String u) throws Exception {
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(60000);
            c.setRequestProperty("User-Agent", "DeskKiosk");
            int rc = c.getResponseCode();
            if (rc >= 300 && rc < 400) { u = new URL(new URL(u), c.getHeaderField("Location")).toString(); c.disconnect(); continue; }
            if (rc != 200) throw new Exception("HTTP " + rc);
            InputStream in = c.getInputStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            in.close();
            c.disconnect();
            return out.toByteArray();
        }
        throw new Exception("리디렉션이 너무 많아요");
    }

    static void install(Context ctx, byte[] apk) throws Exception {
        PackageInstaller pi = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        p.setAppPackageName(ctx.getPackageName());
        int id = pi.createSession(p);
        PackageInstaller.Session s = pi.openSession(id);
        OutputStream os = s.openWrite("desk-kiosk.apk", 0, apk.length);
        os.write(apk);
        s.fsync(os);
        os.close();
        Intent i = new Intent(ctx, InstallReceiver.class);
        PendingIntent pend = PendingIntent.getBroadcast(ctx, id, i, PendingIntent.FLAG_UPDATE_CURRENT);
        s.commit(pend.getIntentSender());
        s.close();
    }

    static void toast(final Context c, final String t) {
        new Handler(Looper.getMainLooper()).post(() -> Toast.makeText(c, t, Toast.LENGTH_LONG).show());
    }
}
