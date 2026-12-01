const fs = require('node:fs');
const path = require('node:path');
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withMainApplication,
} = require('expo/config-plugins');

const PACKAGE_NAME = 'com.safereturn.app';

const KOTLIN_MODULE = `package ${PACKAGE_NAME}

import android.Manifest
import android.app.AppOpsManager
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Process
import android.provider.CallLog
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

class SafeReturnDeviceContextModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "SafeReturnDeviceContext"

  private fun toIso(millis: Long): String {
    val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
    sdf.timeZone = TimeZone.getTimeZone("UTC")
    return sdf.format(Date(millis))
  }

  @ReactMethod
  fun getRecentCalls(promise: Promise) {
    try {
      val granted = ContextCompat.checkSelfPermission(
        reactContext,
        Manifest.permission.READ_CALL_LOG
      ) == PackageManager.PERMISSION_GRANTED

      if (!granted) {
        promise.reject("PERMISSION_DENIED", "READ_CALL_LOG permission not granted")
        return
      }

      val results = Arguments.createArray()
      val projection = arrayOf(
        CallLog.Calls.CACHED_NAME,
        CallLog.Calls.NUMBER,
        CallLog.Calls.TYPE,
        CallLog.Calls.DATE,
        CallLog.Calls.DURATION
      )

      val cursor = reactContext.contentResolver.query(
        CallLog.Calls.CONTENT_URI,
        projection,
        null,
        null,
        "\${CallLog.Calls.DATE} DESC"
      )

      cursor?.use { c ->
        var count = 0
        val nameIdx = c.getColumnIndex(CallLog.Calls.CACHED_NAME)
        val numIdx = c.getColumnIndex(CallLog.Calls.NUMBER)
        val typeIdx = c.getColumnIndex(CallLog.Calls.TYPE)
        val dateIdx = c.getColumnIndex(CallLog.Calls.DATE)
        val durIdx = c.getColumnIndex(CallLog.Calls.DURATION)

        while (c.moveToNext() && count < 10) {
          val name = if (nameIdx >= 0) c.getString(nameIdx) else null
          val number = if (numIdx >= 0) c.getString(numIdx) else null
          val callType = if (typeIdx >= 0) c.getInt(typeIdx) else CallLog.Calls.INCOMING_TYPE
          val dateMs = if (dateIdx >= 0) c.getLong(dateIdx) else System.currentTimeMillis()
          val duration = if (durIdx >= 0) c.getInt(durIdx) else 0

          val direction = when (callType) {
            CallLog.Calls.OUTGOING_TYPE -> "outgoing"
            CallLog.Calls.MISSED_TYPE -> "missed"
            else -> "incoming"
          }

          val item = Arguments.createMap().apply {
            putString("contactLabel", name?.takeIf { it.isNotBlank() } ?: number ?: "Unknown")
            putString("direction", direction)
            putString("occurredAt", toIso(dateMs))
            putInt("durationSeconds", duration)
          }
          results.pushMap(item)
          count++
        }
      }

      promise.resolve(results)
    } catch (e: Exception) {
      promise.reject("CALL_LOG_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun getRecentApps(promise: Promise) {
    try {
      val appOps = reactContext.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
      val mode = appOps.unsafeCheckOpNoThrow(
        AppOpsManager.OPSTR_GET_USAGE_STATS,
        Process.myUid(),
        reactContext.packageName
      )
      if (mode != AppOpsManager.MODE_ALLOWED) {
        promise.reject("USAGE_ACCESS_DENIED", "PACKAGE_USAGE_STATS access not granted")
        return
      }

      val usm = reactContext.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
      val endTime = System.currentTimeMillis()
      val startTime = endTime - 1000L * 60L * 60L * 24L
      val stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, startTime, endTime)
        ?.filter { it.lastTimeUsed > 0L }
        ?.sortedByDescending { it.lastTimeUsed }
        ?.take(10)
        ?: emptyList()

      val pm = reactContext.packageManager
      val results = Arguments.createArray()
      for (entry in stats) {
        val label = try {
          val appInfo = pm.getApplicationInfo(entry.packageName, 0)
          pm.getApplicationLabel(appInfo).toString()
        } catch (_: Exception) {
          entry.packageName
        }

        val item = Arguments.createMap().apply {
          putString("appName", label)
          putString("packageName", entry.packageName)
          putString("lastActiveAt", toIso(entry.lastTimeUsed))
        }
        results.pushMap(item)
      }

      promise.resolve(results)
    } catch (e: Exception) {
      promise.reject("USAGE_STATS_ERROR", e.message, e)
    }
  }
}
`;

const KOTLIN_PACKAGE = `package ${PACKAGE_NAME}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class SafeReturnDeviceContextPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(SafeReturnDeviceContextModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

module.exports = function withDeviceContext(config) {
  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    manifest.$ = manifest.$ || {};
    manifest.$['xmlns:tools'] = manifest.$['xmlns:tools'] || 'http://schemas.android.com/tools';

    manifest['uses-permission'] = manifest['uses-permission'] || [];
    const existing = new Set(manifest['uses-permission'].map((p) => p.$?.['android:name']));

    if (!existing.has('android.permission.READ_CALL_LOG')) {
      manifest['uses-permission'].push({
        $: { 'android:name': 'android.permission.READ_CALL_LOG' },
      });
    }
    if (!existing.has('android.permission.PACKAGE_USAGE_STATS')) {
      manifest['uses-permission'].push({
        $: {
          'android:name': 'android.permission.PACKAGE_USAGE_STATS',
          'tools:ignore': 'ProtectedPermissions',
        },
      });
    }

    const app = manifest.application?.[0];
    if (app) {
      app.$ = app.$ || {};
      app.$['android:usesCleartextTraffic'] = 'true';
    }
    return mod;
  });

  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const pkgDir = path.join(
        mod.modRequest.platformProjectRoot,
        'app/src/main/java',
        ...PACKAGE_NAME.split('.')
      );
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(path.join(pkgDir, 'SafeReturnDeviceContextModule.kt'), KOTLIN_MODULE);
      fs.writeFileSync(path.join(pkgDir, 'SafeReturnDeviceContextPackage.kt'), KOTLIN_PACKAGE);
      return mod;
    },
  ]);

  config = withMainApplication(config, (mod) => {
    let contents = mod.modResults.contents;
    if (!contents.includes('SafeReturnDeviceContextPackage()')) {
      contents = contents.replace(
        'PackageList(this).packages.apply {',
        'PackageList(this).packages.apply {\n              add(SafeReturnDeviceContextPackage())'
      );
      mod.modResults.contents = contents;
    }
    return mod;
  });

  config = withAppBuildGradle(config, (mod) => {
    let gradle = mod.modResults.contents;
    if (!gradle.includes('release.keystore')) {
      gradle = gradle.replace(
        'signingConfigs {',
        `signingConfigs {\n        release {\n            if (file('release.keystore').exists()) {\n                storeFile file('release.keystore')\n                storePassword System.getenv('ANDROID_KEYSTORE_PASS')\n                keyAlias System.getenv('ANDROID_KEY_ALIAS')\n                keyPassword System.getenv('ANDROID_KEY_PASS')\n            }\n        }`
      );
      gradle = gradle.replace(
        /release\s*\{\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*signingConfig signingConfigs\.debug/,
        `release {\n            signingConfig file('release.keystore').exists() ? signingConfigs.release : signingConfigs.debug`
      );
      mod.modResults.contents = gradle;
    }
    return mod;
  });

  return config;
};
