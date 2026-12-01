import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Battery from 'expo-battery';
import * as Device from 'expo-device';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import NetInfo from '@react-native-community/netinfo';
import { AppState, NativeModules, Platform } from 'react-native';
import type { ActiveAppEntry, CallLogEntry, DeviceContextSnapshot } from '@safereturn/shared';
import {
  enqueueLocationPoint,
  getQueuedCount,
  peekQueuedPoints,
  removeQueuedPoints,
  type QueuedLocationInput,
} from '../storage/offlineQueue';
import { getSessionMeta, updateWardConfig } from '../storage/session';
import { inspectPermissionHealth } from './permissions';
import { publishEncryptedEvent, subscribeWardChannel } from './relay';

export const BACKGROUND_LOCATION_TASK = 'SAFERETURN_BACKGROUND_LOCATION_TASK';
const IN_APP_CALLS_KEY = 'safereturn_in_app_calls';

let batterySubscription: Battery.Subscription | null = null;
let foregroundLocationSub: Location.LocationSubscription | null = null;
let netInfoUnsubscribe: (() => void) | null = null;
let configSyncUnsubscribe: (() => void) | null = null;
let lastDyingWishSentAt = 0;
let lastGpsAlertSentAt = 0;

interface NativeDeviceContextBridge {
  getRecentCalls?: () => Promise<CallLogEntry[]>;
  getRecentApps?: () => Promise<ActiveAppEntry[]>;
}

export async function recordInAppGuardianCall(contactLabel: string): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(IN_APP_CALLS_KEY);
    const existing: CallLogEntry[] = raw ? JSON.parse(raw) : [];
    const next: CallLogEntry[] = [
      {
        contactLabel,
        direction: 'in_app_guardian' as const,
        occurredAt: new Date().toISOString(),
        durationSeconds: null,
      },
      ...existing,
    ].slice(0, 10);
    await AsyncStorage.setItem(IN_APP_CALLS_KEY, JSON.stringify(next));
    await syncDeviceContext().catch(() => {});
  } catch {
    // ignore
  }
}

export async function syncDeviceContext(): Promise<void> {
  const session = await getSessionMeta();
  if (!session || session.role !== 'ward' || !session.wardConfig) return;

  const net = await NetInfo.fetch().catch(() => null);
  if (net && !net.isConnected) return;

  const bridge = (NativeModules as Record<string, NativeDeviceContextBridge | undefined>)
    .SafeReturnDeviceContext;

  let recentCalls: CallLogEntry[] = [];
  let recentApps: ActiveAppEntry[] = [];
  let callLogSupported = false;
  let usageStatsSupported = false;

  if (Platform.OS === 'android' && bridge) {
    if (bridge.getRecentCalls) {
      try {
        recentCalls = await bridge.getRecentCalls();
        callLogSupported = true;
      } catch {
        callLogSupported = false;
      }
    }
    if (bridge.getRecentApps) {
      try {
        recentApps = await bridge.getRecentApps();
        usageStatsSupported = true;
      } catch {
        usageStatsSupported = false;
      }
    }
  }

  try {
    const raw = await AsyncStorage.getItem(IN_APP_CALLS_KEY);
    if (raw) {
      const inAppCalls = JSON.parse(raw) as CallLogEntry[];
      recentCalls = [...inAppCalls, ...recentCalls].slice(0, 15);
    }
  } catch {
    // ignore
  }

  const appState =
    AppState.currentState === 'active' ||
    AppState.currentState === 'background' ||
    AppState.currentState === 'inactive'
      ? AppState.currentState
      : 'unknown';

  const context: DeviceContextSnapshot = {
    wardId: session.wardConfig.pairingCode,
    platform: Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'unknown',
    osVersion: Device.osVersion ?? null,
    deviceModel: Device.modelName || Device.deviceName || null,
    networkType: net?.isConnected ? net.type : 'offline',
    appState,
    callLogSupported,
    usageStatsSupported,
    recentCalls,
    recentApps,
    recordedAt: new Date().toISOString(),
  };

  await publishEncryptedEvent(session.wardConfig.pairingCode, {
    kind: 'DEVICE_CONTEXT',
    context,
    sentAt: new Date().toISOString(),
  });
}

async function readBatterySnapshot(): Promise<{
  batteryLevel: number | null;
  isCharging: boolean | null;
}> {
  try {
    const [level, state] = await Promise.all([
      Battery.getBatteryLevelAsync(),
      Battery.getBatteryStateAsync(),
    ]);
    const pct = level >= 0 ? Math.round(level * 100) : null;
    const isCharging =
      state === Battery.BatteryState.CHARGING || state === Battery.BatteryState.FULL;
    return { batteryLevel: pct, isCharging };
  } catch {
    return { batteryLevel: null, isCharging: null };
  }
}

async function readNetworkType(): Promise<string | null> {
  try {
    const state = await NetInfo.fetch();
    return state.isConnected ? state.type : 'offline';
  } catch {
    return null;
  }
}

export async function flushOfflineQueue(): Promise<{ flushed: number; remaining: number }> {
  const session = await getSessionMeta();
  if (!session || session.role !== 'ward' || !session.wardConfig) {
    return { flushed: 0, remaining: await getQueuedCount() };
  }

  const net = await NetInfo.fetch();
  if (!net.isConnected) {
    return { flushed: 0, remaining: await getQueuedCount() };
  }

  let totalFlushed = 0;
  while (true) {
    const { ids, points } = await peekQueuedPoints(50);
    if (points.length === 0) break;
    await publishEncryptedEvent(session.wardConfig.pairingCode, {
      kind: 'TELEMETRY_BATCH',
      points,
      sentAt: new Date().toISOString(),
    });
    await removeQueuedPoints(ids);
    totalFlushed += points.length;
    if (points.length < 50) break;
  }

  return { flushed: totalFlushed, remaining: await getQueuedCount() };
}

export async function captureAndEnqueueLocation(
  coords: {
    latitude: number;
    longitude: number;
    accuracy?: number | null;
    altitude?: number | null;
    speed?: number | null;
    heading?: number | null;
    timestamp?: number;
  },
  options: { isDyingWish?: boolean } = {}
): Promise<void> {
  const session = await getSessionMeta();
  if (!session || session.role !== 'ward' || !session.wardConfig) return;

  const [{ batteryLevel, isCharging }, health, networkType] = await Promise.all([
    readBatterySnapshot(),
    inspectPermissionHealth(),
    readNetworkType(),
  ]);

  const isCriticallyLow =
    Boolean(options.isDyingWish) ||
    (batteryLevel !== null && batteryLevel <= 10 && isCharging !== true);

  const point: QueuedLocationInput = {
    wardId: session.wardConfig.pairingCode,
    latitude: coords.latitude,
    longitude: coords.longitude,
    accuracyMeters: coords.accuracy ?? null,
    altitudeMeters: coords.altitude ?? null,
    speedMps:
      coords.speed !== null && coords.speed !== undefined && coords.speed >= 0
        ? coords.speed
        : null,
    headingDegrees:
      coords.heading !== null && coords.heading !== undefined && coords.heading >= 0
        ? coords.heading
        : null,
    batteryLevel,
    isCharging,
    gpsEnabled: health.gpsServicesEnabled,
    permissionState: health.permissionState,
    networkType,
    isDyingWish: isCriticallyLow,
    isMoving: coords.speed !== null && coords.speed !== undefined ? coords.speed > 0.6 : null,
    recordedAt: new Date(coords.timestamp ?? Date.now()).toISOString(),
  };

  await enqueueLocationPoint(point);

  try {
    await flushOfflineQueue();
    await syncDeviceContext();
  } catch {
    // Keep buffered in SQLite; will flush on next online ping or NetInfo reconnect
  }
}

if (!TaskManager.isTaskDefined(BACKGROUND_LOCATION_TASK)) {
  TaskManager.defineTask(BACKGROUND_LOCATION_TASK, async ({ data, error }) => {
    if (error) return;
    const locData = data as { locations?: Location.LocationObject[] } | undefined;
    const locations = locData?.locations;
    if (!locations || locations.length === 0) return;

    for (const loc of locations) {
      await captureAndEnqueueLocation(
        {
          latitude: loc.coords.latitude,
          longitude: loc.coords.longitude,
          accuracy: loc.coords.accuracy,
          altitude: loc.coords.altitude,
          speed: loc.coords.speed,
          heading: loc.coords.heading,
          timestamp: loc.timestamp,
        },
        {}
      );
    }
  });
}

export async function captureInstantPing(
  isDyingWish: boolean = false
): Promise<Location.LocationObject | null> {
  const health = await inspectPermissionHealth();
  if (!health.gpsServicesEnabled || !health.foregroundLocation) {
    const session = await getSessionMeta();
    const now = Date.now();
    if (session?.wardConfig && now - lastGpsAlertSentAt > 10 * 60_000) {
      lastGpsAlertSentAt = now;
      const { batteryLevel } = await readBatterySnapshot();
      await publishEncryptedEvent(session.wardConfig.pairingCode, {
        kind: 'TAMPER',
        tamperType: health.gpsServicesEnabled ? 'PERMISSION_REVOKED' : 'GPS_DISABLED',
        latitude: null,
        longitude: null,
        batteryLevel,
        details: health.gpsServicesEnabled
          ? 'Location permission revoked on ward phone.'
          : 'Device GPS / Location Services turned off on ward phone.',
        sentAt: new Date().toISOString(),
      }).catch(() => {});
    }
    return null;
  }

  const loc = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.High,
  });

  await captureAndEnqueueLocation(
    {
      latitude: loc.coords.latitude,
      longitude: loc.coords.longitude,
      accuracy: loc.coords.accuracy,
      altitude: loc.coords.altitude,
      speed: loc.coords.speed,
      heading: loc.coords.heading,
      timestamp: loc.timestamp,
    },
    { isDyingWish }
  );

  return loc;
}

export async function sendWardSos(options: {
  latitude: number | null;
  longitude: number | null;
  batteryLevel: number | null;
  message: string;
}): Promise<void> {
  const session = await getSessionMeta();
  if (!session || session.role !== 'ward' || !session.wardConfig) {
    throw new Error('Device is not paired');
  }
  await publishEncryptedEvent(session.wardConfig.pairingCode, {
    kind: 'SOS',
    latitude: options.latitude,
    longitude: options.longitude,
    batteryLevel: options.batteryLevel,
    message: options.message,
    sentAt: new Date().toISOString(),
  });
}

export async function startWardBackgroundProtection(
  onConfigSynced?: () => void
): Promise<{
  started: boolean;
  reason?: string;
}> {
  const health = await inspectPermissionHealth();
  if (!health.foregroundLocation) {
    return { started: false, reason: 'Location permission is not granted yet.' };
  }

  let modeReason: string | undefined;

  try {
    const alreadyRunning = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    if (!alreadyRunning) {
      await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
        accuracy: Location.Accuracy.Balanced,
        timeInterval: 30_000,
        distanceInterval: 15,
        deferredUpdatesInterval: 60_000,
        showsBackgroundLocationIndicator: true,
        pausesUpdatesAutomatically: false,
        foregroundService: {
          notificationTitle: 'SafeReturn Protection Active',
          notificationBody: 'Sharing encrypted live location with your guardian.',
          notificationColor: '#2563EB',
        },
      });
    }
  } catch {
    if (!foregroundLocationSub) {
      foregroundLocationSub = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.Balanced,
          timeInterval: 30_000,
          distanceInterval: 15,
        },
        (loc) => {
          captureAndEnqueueLocation({
            latitude: loc.coords.latitude,
            longitude: loc.coords.longitude,
            accuracy: loc.coords.accuracy,
            altitude: loc.coords.altitude,
            speed: loc.coords.speed,
            heading: loc.coords.heading,
            timestamp: loc.timestamp,
          }).catch(() => {});
        }
      ).catch(() => null);
    }
    modeReason = 'Foreground tracking active.';
  }

  if (!batterySubscription) {
    try {
      batterySubscription = Battery.addBatteryLevelListener(async ({ batteryLevel }) => {
        const pct = Math.round(batteryLevel * 100);
        const now = Date.now();
        if (pct <= 10 && now - lastDyingWishSentAt > 5 * 60_000) {
          lastDyingWishSentAt = now;
          await captureInstantPing(true).catch(() => {});
        }
      });
    } catch {
      // Ignore if unavailable
    }
  }

  if (!netInfoUnsubscribe) {
    netInfoUnsubscribe = NetInfo.addEventListener((state) => {
      if (state.isConnected) {
        flushOfflineQueue().catch(() => {});
        syncDeviceContext().catch(() => {});
      }
    });
  }

  // Listen for CONFIG_SYNC updates pushed by the Guardian
  const session = await getSessionMeta();
  if (session?.wardConfig && !configSyncUnsubscribe) {
    configSyncUnsubscribe = subscribeWardChannel(
      session.wardConfig.pairingCode,
      async ({ envelope }) => {
        if (envelope.kind === 'CONFIG_SYNC') {
          await updateWardConfig({
            wardName: envelope.wardName,
            homeAddress: envelope.homeAddress,
            homeLatitude: envelope.homeLatitude,
            homeLongitude: envelope.homeLongitude,
            guardianName: envelope.guardianName,
            guardianPhone: envelope.guardianPhone,
          });
          onConfigSynced?.();
        }
      }
    );
  }

  await captureInstantPing(false).catch(() => {});
  await syncDeviceContext().catch(() => {});

  return { started: true, reason: modeReason };
}

export async function stopWardBackgroundProtection(): Promise<void> {
  try {
    const running = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    if (running) {
      await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    }
  } catch {
    // ignore
  }
  foregroundLocationSub?.remove();
  foregroundLocationSub = null;
  batterySubscription?.remove();
  batterySubscription = null;
  netInfoUnsubscribe?.();
  netInfoUnsubscribe = null;
  configSyncUnsubscribe?.();
  configSyncUnsubscribe = null;
}
