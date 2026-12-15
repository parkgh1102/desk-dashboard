package com.desk.kiosk;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.Toast;

import java.util.Locale;

/**
 * 출퇴근 단말기 전용 앱: 전체 화면 웹뷰로 출퇴근 페이지를 띄움.
 * - 화면 항상 켜짐, 상태바·내비게이션바 숨김, 기본 홈 앱으로 지정 가능
 * - 왼쪽 위 모서리를 3초 안에 5번 누르면 관리 메뉴 (주소 바꾸기·업데이트·안드로이드 설정·종료)
 * - 웹 페이지에서 window.Kiosk (음성·밝기·업데이트) 와 window.fully(Fully Kiosk 호환) 사용 가능
 */
public class MainActivity extends Activity {
    static final String DEFAULT_URL = "https://parkgh1102.github.io/desk-dashboard/attendance/";
    static final String PREFS = "kiosk";

    WebView web;
    TextToSpeech tts;
    boolean ttsReady = false;
    final Handler ui = new Handler(Looper.getMainLooper());
    final Runnable adbKeeper = new Runnable() { public void run() { BootReceiver.keepWifiAdb(MainActivity.this); ui.postDelayed(this, 5 * 60000); } };
    boolean showingError = false;
    int cornerTaps = 0;
    long cornerFirst = 0;

    SharedPreferences prefs() { return getSharedPreferences(PREFS, MODE_PRIVATE); }
    String homeUrl() { return prefs().getString("url", DEFAULT_URL); }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        ui.postDelayed(adbKeeper, 60000);
        wifiGuard();
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD);

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#E4EDFC"));
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= 21) s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setUserAgentString(s.getUserAgentString() + " DeskKiosk/" + BuildConfig.VERSION_NAME);

        web.addJavascriptInterface(new Bridge(), "Kiosk");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest req) {
                // 사람 감지용 전면 카메라: 우리 페이지에만 허용
                ui.post(() -> {
                    String host = req.getOrigin() != null ? req.getOrigin().getHost() : "";
                    if (host != null && host.endsWith("github.io")) req.grant(req.getResources()); else req.deny();
                });
            }
        });

        initTts();

        if (Build.VERSION.SDK_INT >= 23 && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.CAMERA}, 1);
        }

        setupDeviceOwner();
        if (!openFromIntent(getIntent())) web.loadUrl(homeUrl());
        Updater.scheduleCheck(this, false);
    }

    /** 기기 소유자(adb로 한 번 지정)일 때: 홈 앱 고정, 충전 중 화면 유지 */
    void setupDeviceOwner() {
        DevicePolicyManager dpm = (DevicePolicyManager) getSystemService(Context.DEVICE_POLICY_SERVICE);
        if (dpm == null || !dpm.isDeviceOwnerApp(getPackageName())) return;
        ComponentName admin = new ComponentName(this, AdminReceiver.class);
        try {
            IntentFilter f = new IntentFilter(Intent.ACTION_MAIN);
            f.addCategory(Intent.CATEGORY_HOME);
            f.addCategory(Intent.CATEGORY_DEFAULT);
            dpm.addPersistentPreferredActivity(admin, f, new ComponentName(this, MainActivity.class));
        } catch (Exception ignored) { }
        try {
            dpm.setGlobalSetting(admin, Settings.Global.STAY_ON_WHILE_PLUGGED_IN, "7");
        } catch (Exception ignored) { }
    }

    /** PC에서 'adb shell am start -n com.desk.kiosk/.MainActivity -d <주소>' 로 설정 링크를 한 번 열기 (저장은 안 함) */
    boolean openFromIntent(Intent i) {
        // 점검용: adb shell am start -n com.desk.kiosk/.MainActivity --es say "안녕하세요"
        if (i != null && i.hasExtra("say")) {
            final String t = i.getStringExtra("say");
            android.util.Log.i("Kiosk", "say test, tts " + ttsState);
            if (ttsReady && t != null) tts.speak(t, TextToSpeech.QUEUE_FLUSH, null, "test");
            i.removeExtra("say");
        }
        if (i == null || i.getData() == null) return false;
        String u = i.getDataString();
        if (u == null || !u.startsWith("https://parkgh1102.github.io/")) return false;
        showingError = false;
        web.loadUrl(u);
        return true;
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        openFromIntent(i);
    }

    @Override
    protected void onResume() {
        super.onResume();
        BootReceiver.keepWifiAdb(this); // 와이파이가 늦게 붙어 부팅 때 못 켰으면 여기서 다시
        hideBars();
        // 음성 엔진을 새로 설치하고 돌아온 경우 (준비 중일 땐 건드리지 않음 — 중간에 끊으면 실패로 끝남)
        if (!"ok".equals(ttsState) && !"init".equals(ttsState) && System.currentTimeMillis() - ttsAt > 10000) initTts();
    }

    /* ---------- 음성 (TTS) ---------- */
    String ttsState = "init"; // init | ok | no-engine | no-korean
    long ttsAt = 0;
    void initTts() {
        if (tts != null) { try { tts.shutdown(); } catch (Exception e) {} }
        ttsState = "init"; ttsAt = System.currentTimeMillis();
        final TextToSpeech[] me = new TextToSpeech[1];
        me[0] = tts = new TextToSpeech(this, st -> {
            if (me[0] != tts) return; // 예전 것의 응답은 무시
            if (st != TextToSpeech.SUCCESS) { ttsState = "no-engine"; ttsReady = false; android.util.Log.i("Kiosk", "tts init fail " + st); return; }
            int r = tts.setLanguage(Locale.KOREAN);
            if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) { ttsState = "no-korean"; ttsReady = true; }
            else { ttsState = "ok"; ttsReady = true; }
            android.util.Log.i("Kiosk", "tts " + ttsState + " engine=" + tts.getDefaultEngine() + " lang=" + r);
        });
        ui.postDelayed(() -> { if ("init".equals(ttsState)) ttsState = "no-engine"; }, 15000);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideBars();
    }

    void hideBars() {
        web.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }

    /** 왼쪽 위 모서리 5번 → 관리 메뉴 */
    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        if (ev.getActionMasked() == MotionEvent.ACTION_DOWN) {
            float edge = 90 * getResources().getDisplayMetrics().density;
            if (ev.getX() < edge && ev.getY() < edge) {
                long now = System.currentTimeMillis();
                if (now - cornerFirst > 3000) { cornerFirst = now; cornerTaps = 0; }
                if (++cornerTaps >= 5) { cornerTaps = 0; showAdminMenu(); }
            }
        }
        return super.dispatchTouchEvent(ev);
    }

    void showAdminMenu() {
        String[] items = {"새로고침", "처음 화면(출퇴근)으로", "주소 바꾸기", "앱 업데이트 확인", "안드로이드 설정 열기", "기본 홈 앱 고르기", "앱 끝내기"};
        new AlertDialog.Builder(this)
                .setTitle("키오스크 관리 · v" + BuildConfig.VERSION_NAME)
                .setItems(items, (d, i) -> {
                    switch (i) {
                        case 0: web.reload(); break;
                        case 1: web.loadUrl(homeUrl()); break;
                        case 2: askUrl(); break;
                        case 3: Updater.check(this, true); break;
                        case 4: openSystemSettings(); break;
                        case 5: startActivity(new Intent(Settings.ACTION_HOME_SETTINGS)); break;
                        case 6: finishAndRemoveTask(); break;
                    }
                }).show();
    }

    void askUrl() {
        final EditText in = new EditText(this);
        in.setText(homeUrl());
        new AlertDialog.Builder(this).setTitle("처음 열 주소").setView(in)
                .setNeutralButton("기본값", (d, w) -> { prefs().edit().remove("url").apply(); web.loadUrl(homeUrl()); })
                .setNegativeButton("취소", null)
                .setPositiveButton("저장", (d, w) -> {
                    String u = in.getText().toString().trim();
                    if (u.startsWith("http")) { prefs().edit().putString("url", u).apply(); web.loadUrl(u); }
                }).show();
    }

    void openSystemSettings() {
        Intent i = new Intent(Settings.ACTION_SETTINGS);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(i);
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); // 앱이 닫히지 않게 뒤로가기는 페이지 안에서만
    }

    /* ---------- 와이파이 끊김 줄이기 + 다시 붙으면 무선 디버깅 바로 켜기 ----------
       와이파이가 잠깐이라도 끊기면 안드로이드가 무선 디버깅을 끔(켜면 포트가 새로 바뀜). */
    android.net.wifi.WifiManager.WifiLock wifiLock;
    android.net.ConnectivityManager.NetworkCallback netCb;
    @SuppressWarnings("deprecation")
    void wifiGuard() {
        try {
            android.net.wifi.WifiManager wm = (android.net.wifi.WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            wifiLock = wm.createWifiLock(android.net.wifi.WifiManager.WIFI_MODE_FULL_HIGH_PERF, "kiosk");
            wifiLock.setReferenceCounted(false);
            wifiLock.acquire(); // 절전으로 와이파이가 쉬거나 끊기는 것 막음
        } catch (Exception ignored) { }
        try {
            android.net.ConnectivityManager cm = (android.net.ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            android.net.NetworkRequest req = new android.net.NetworkRequest.Builder().addTransportType(android.net.NetworkCapabilities.TRANSPORT_WIFI).build();
            netCb = new android.net.ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(android.net.Network n) {
                    ui.postDelayed(new Runnable() { public void run() { BootReceiver.keepWifiAdb(MainActivity.this); } }, 3000);
                }
            };
            cm.registerNetworkCallback(req, netCb);
        } catch (Exception ignored) { }
    }

    @Override
    protected void onDestroy() {
        try { if (wifiLock != null && wifiLock.isHeld()) wifiLock.release(); } catch (Exception ignored) { }
        try { if (netCb != null) ((android.net.ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE)).unregisterNetworkCallback(netCb); } catch (Exception ignored) { }
        if (tts != null) tts.shutdown();
        super.onDestroy();
    }

    /* ---------- 웹뷰 ---------- */
    class Client extends WebViewClient {
        @Override
        public void onPageFinished(WebView v, String url) {
            if (showingError) return;
            // Fully Kiosk 대신 이 앱이 같은 기능을 제공 (대시보드 코드 그대로 사용)
            v.evaluateJavascript("if(!window.fully){window.fully={" +
                    "textToSpeech:function(t){Kiosk.speak(String(t))}," +
                    "stopTextToSpeech:function(){Kiosk.stopSpeak()}," +
                    "setScreenBrightness:function(b){Kiosk.setBrightness(+b)}," +
                    "getScreenBrightness:function(){return Kiosk.getBrightness()}," +
                    "bind:function(){}};}", null);
        }

        @Override
        public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError err) {
            if (req.isForMainFrame()) showOffline(String.valueOf(err.getDescription()));
        }

        @Override
        public void onReceivedSslError(WebView v, SslErrorHandler h, SslError e) {
            h.cancel(); // 인증서 오류는 열지 않음 (기기 시계가 틀리면 생길 수 있음)
            showOffline("보안 연결 오류 · 기기 날짜·시간을 확인하세요");
        }
    }

    void showOffline(String why) {
        showingError = true;
        String html = "<html><body style='margin:0;height:100vh;display:flex;align-items:center;justify-content:center;flex-direction:column;" +
                "background:#e4edfc;font-family:sans-serif;color:#1b2333;text-align:center'>" +
                "<div style='font-size:64px'>📡</div><h2>인터넷 연결을 기다리는 중</h2>" +
                "<p style='color:#5d6a80'>" + why.replace("<", "") + "</p><p style='color:#8a95a8'>20초 뒤 다시 시도해요</p></body></html>";
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
        ui.removeCallbacksAndMessages(null);
        ui.postDelayed(() -> { showingError = false; web.loadUrl(homeUrl()); }, 20000);
    }

    /* ---------- 웹 페이지에서 부르는 기능 (window.Kiosk) ---------- */
    class Bridge {
        @JavascriptInterface public String version() { return BuildConfig.VERSION_NAME; }
        @JavascriptInterface public int versionCode() { return BuildConfig.VERSION_CODE; }

        @JavascriptInterface public void speak(String t) {
            if (ttsReady && t != null) tts.speak(t, TextToSpeech.QUEUE_FLUSH, null, "k" + System.currentTimeMillis());
        }

        @JavascriptInterface public void stopSpeak() { if (ttsReady) tts.stop(); }

        /** ok | no-engine | no-korean | init */
        @JavascriptInterface public String ttsStatus() { return ttsState; }

        /** 음성 엔진(구글 음성 합성) 설치 화면 / 한국어 음성 데이터 설치 화면 열기 */
        @JavascriptInterface public void openTtsInstall() {
            ui.post(() -> {
                try {
                    if ("no-korean".equals(ttsState)) {
                        startActivity(new Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                        return;
                    }
                    startActivity(new Intent(Intent.ACTION_VIEW, android.net.Uri.parse("market://details?id=com.google.android.tts")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                } catch (Exception e) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, android.net.Uri.parse("https://play.google.com/store/apps/details?id=com.google.android.tts")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception e2) {}
                }
            });
        }

        /** 0~255, 음수면 시스템 설정 따름 */
        @JavascriptInterface public void setBrightness(final int v) {
            ui.post(() -> {
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.screenBrightness = v < 0 ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE : Math.max(0.01f, Math.min(1f, v / 255f));
                getWindow().setAttributes(lp);
            });
        }

        @JavascriptInterface public int getBrightness() {
            float b = getWindow().getAttributes().screenBrightness;
            return b < 0 ? 128 : Math.round(b * 255);
        }

        @JavascriptInterface public void checkUpdate(final boolean manual) { ui.post(() -> Updater.check(MainActivity.this, manual)); }

        @JavascriptInterface public void openSystemSettings() { ui.post(MainActivity.this::openSystemSettings); }

        @JavascriptInterface public void reload() { ui.post(() -> web.reload()); }

        @JavascriptInterface public void toast(final String t) { ui.post(() -> Toast.makeText(MainActivity.this, t, Toast.LENGTH_SHORT).show()); }
    }
}
