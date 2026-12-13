package com.desk.kiosk;

import android.app.admin.DeviceAdminReceiver;

/** 'adb shell dpm set-device-owner com.desk.kiosk/.AdminReceiver' 로 지정하면 조용한 자동 업데이트·홈 고정 가능 */
public class AdminReceiver extends DeviceAdminReceiver { }
