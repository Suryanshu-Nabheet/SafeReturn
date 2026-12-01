import type { ExpoConfig, ConfigContext } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'SafeReturn',
  slug: 'safereturn',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'light',
  scheme: 'safereturn',
  ios: {
    supportsTablet: false,
    bundleIdentifier: 'com.safereturn.app',
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      NSLocationWhenInUseUsageDescription:
        'SafeReturn uses your location so your family guardian can guide you safely home.',
      NSLocationAlwaysAndWhenInUseUsageDescription:
        'SafeReturn needs Always-On Location to protect elderly family members and children even when the app is in the background or screen is locked.',
      NSLocationAlwaysUsageDescription:
        'SafeReturn keeps background location active to send SOS and low-battery last-known positions to your guardian.',
      NSMotionUsageDescription:
        'SafeReturn uses motion activity to optimize battery usage and detect unexpected movement.',
      UIBackgroundModes: ['location', 'fetch', 'remote-notification'],
    },
  },
  android: {
    package: 'com.safereturn.app',
    versionCode: 1,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundColor: '#2563EB',
    },
    permissions: [
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
      'ACCESS_BACKGROUND_LOCATION',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_LOCATION',
      'RECEIVE_BOOT_COMPLETED',
      'REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
      'POST_NOTIFICATIONS',
      'ACTIVITY_RECOGNITION',
      'WAKE_LOCK',
    ],
  },
  web: {
    favicon: './assets/favicon.png',
  },
  plugins: [
    [
      'expo-splash-screen',
      {
        image: './assets/splash-icon.png',
        backgroundColor: '#F8FAFC',
        imageWidth: 180,
      },
    ],
    [
      'expo-location',
      {
        locationAlwaysAndWhenInUsePermission:
          'Allow SafeReturn to always access location so guardians can locate you in an emergency.',
        locationAlwaysPermission:
          'Allow SafeReturn to track location in the background for continuous family safety.',
        locationWhenInUsePermission:
          'Allow SafeReturn to access your location while using the app.',
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
      },
    ],
    'expo-sqlite',
    'expo-secure-store',
    [
      'expo-notifications',
      {
        icon: './assets/notification-icon.png',
        color: '#2563EB',
      },
    ],
    './plugins/withDeviceContext',
  ],
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3001',
  },
});
