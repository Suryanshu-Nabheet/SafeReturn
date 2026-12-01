import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { Linking, PermissionsAndroid, Platform } from 'react-native';

export interface PermissionHealth {
  foregroundLocation: boolean;
  backgroundLocation: boolean;
  gpsServicesEnabled: boolean;
  notifications: boolean;
  permissionState: 'always' | 'when_in_use' | 'denied' | 'unknown';
}

export async function inspectPermissionHealth(): Promise<PermissionHealth> {
  const [fg, bg, gpsServicesEnabled, notif] = await Promise.all([
    Location.getForegroundPermissionsAsync().catch(() => ({ granted: false })),
    Location.getBackgroundPermissionsAsync().catch(() => ({ granted: false })),
    Location.hasServicesEnabledAsync().catch(() => false),
    Notifications.getPermissionsAsync().catch(() => ({ granted: false })),
  ]);

  let permissionState: PermissionHealth['permissionState'] = 'denied';
  if (bg.granted) {
    permissionState = 'always';
  } else if (fg.granted) {
    permissionState = 'when_in_use';
  }

  return {
    foregroundLocation: fg.granted,
    backgroundLocation: bg.granted,
    gpsServicesEnabled,
    notifications: notif.granted,
    permissionState,
  };
}

export async function requestFullSafetyPermissions(): Promise<PermissionHealth> {
  const fg = await Location.requestForegroundPermissionsAsync().catch(() => ({ granted: false }));
  if (fg.granted) {
    await Location.requestBackgroundPermissionsAsync().catch(() => {});
  }
  await Notifications.requestPermissionsAsync().catch(() => {});
  if (Platform.OS === 'android') {
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.READ_CALL_LOG).catch(() => {});
  }
  return inspectPermissionHealth();
}

export async function openDeviceAppSettings(): Promise<void> {
  await Linking.openSettings();
}

export async function openAndroidUsageAccessSettings(): Promise<void> {
  if (Platform.OS === 'android') {
    try {
      await Linking.sendIntent('android.settings.USAGE_ACCESS_SETTINGS');
      return;
    } catch {
      // Fallback to standard app settings if OEM blocks direct intent
    }
  }
  await Linking.openSettings();
}

export async function openAndroidBatterySettings(): Promise<void> {
  if (Platform.OS === 'android') {
    try {
      await Linking.sendIntent('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS');
      return;
    } catch {
      // Fallback
    }
  }
  await Linking.openSettings();
}

export function getOsLockGuidance(): { title: string; steps: string[] } {
  if (Platform.OS === 'ios') {
    return {
      title: 'Lock Location ON via iOS Screen Time',
      steps: [
        'Open iOS Settings > Screen Time > Content & Privacy Restrictions.',
        'Enable Restrictions and set a Guardian Screen Time Passcode.',
        'Tap Location Services > set to "Don’t Allow Changes".',
        'Ensure SafeReturn is set to "Always" before locking.',
      ],
    };
  }
  return {
    title: 'Prevent Killing App & Locking GPS on Android',
    steps: [
      'Open Android Settings > Apps > SafeReturn > Battery > set to "Unrestricted".',
      'Set Location Permission to "Allow all the time".',
      'For kids or elders who may toggle GPS off, configure Google Family Link on this device to restrict Location settings.',
    ],
  };
}
