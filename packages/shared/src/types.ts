export type UserRole = 'guardian' | 'ward';

export type WardCategory = 'elder' | 'child' | 'other';

export type AlertType =
  | 'SOS'
  | 'LOW_BATTERY_DYING_WISH'
  | 'GPS_DISABLED'
  | 'PERMISSION_REVOKED'
  | 'ZONE_EXIT'
  | 'ZONE_ENTER'
  | 'OFFLINE_TIMEOUT'
  | 'SHUTDOWN_DETECTED';

export type AlertSeverity = 'critical' | 'high' | 'medium' | 'info';

export type AlertStatus = 'active' | 'acknowledged' | 'resolved';

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  createdAt: string;
}

export interface WardProfile {
  id: string;
  guardianId: string;
  wardUserId: string | null;
  deviceId: string | null;
  fullName: string;
  category: WardCategory;
  age: number | null;
  phone: string;
  photoUrl: string | null;
  medicalNotes: string | null;
  bloodGroup: string | null;
  manualImei: string | null;
  deviceModel: string | null;
  homeAddress: string | null;
  homeLatitude: number | null;
  homeLongitude: number | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  pairingCode: string | null;
  pairingExpiresAt: string | null;
  pairedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LocationPoint {
  id?: string;
  wardId: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  altitudeMeters: number | null;
  speedMps: number | null;
  headingDegrees: number | null;
  batteryLevel: number | null; // 0..100
  isCharging: boolean | null;
  gpsEnabled: boolean;
  permissionState: 'always' | 'when_in_use' | 'denied' | 'unknown';
  networkType: string | null;
  isDyingWish: boolean;
  isMoving: boolean | null;
  recordedAt: string; // ISO8601
  receivedAt?: string;
}

export interface SafeZone {
  id: string;
  wardId: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  notifyOnExit: boolean;
  notifyOnEnter: boolean;
  active: boolean;
  createdAt: string;
}

export interface AlertEvent {
  id: string;
  wardId: string;
  type: AlertType;
  severity: AlertSeverity;
  status: AlertStatus;
  title: string;
  message: string;
  latitude: number | null;
  longitude: number | null;
  batteryLevel: number | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
}

export interface CallLogEntry {
  contactLabel: string;
  direction: 'incoming' | 'outgoing' | 'missed' | 'in_app_guardian';
  occurredAt: string;
  durationSeconds: number | null;
}

export interface ActiveAppEntry {
  appName: string;
  packageName: string;
  lastActiveAt: string;
}

export interface DeviceContextSnapshot {
  id?: string;
  wardId: string;
  platform: 'ios' | 'android' | 'unknown';
  osVersion: string | null;
  deviceModel: string | null;
  networkType: string | null;
  appState: 'active' | 'background' | 'inactive' | 'unknown';
  callLogSupported: boolean;
  usageStatsSupported: boolean;
  recentCalls: CallLogEntry[];
  recentApps: ActiveAppEntry[];
  recordedAt: string;
  receivedAt?: string;
}

export interface WardLiveStatus {
  ward: WardProfile;
  latestLocation: LocationPoint | null;
  latestContext?: DeviceContextSnapshot | null;
  activeAlertsCount: number;
  safeZones: SafeZone[];
  isInsideAnySafeZone: boolean;
  currentSafeZoneNames: string[];
}

export interface EmergencySharePayload {
  token: string;
  expiresAt: string;
  ward: {
    fullName: string;
    category: WardCategory;
    age: number | null;
    phone: string;
    photoUrl: string | null;
    medicalNotes: string | null;
    bloodGroup: string | null;
    manualImei: string | null;
    deviceModel: string | null;
    homeAddress: string | null;
    emergencyContactName: string | null;
    emergencyContactPhone: string | null;
  };
  guardian: {
    name: string;
    phone: string;
  };
  latestLocation: LocationPoint | null;
  breadcrumbs: LocationPoint[];
  activeAlerts: AlertEvent[];
}

export type WsServerEvent =
  | { type: 'CONNECTED'; userId: string; timestamp: string }
  | { type: 'LOCATION_UPDATE'; wardId: string; location: LocationPoint }
  | { type: 'DEVICE_CONTEXT_UPDATE'; wardId: string; context: DeviceContextSnapshot }
  | { type: 'ALERT_CREATED'; alert: AlertEvent }
  | { type: 'ALERT_UPDATED'; alert: AlertEvent }
  | { type: 'WARD_PAIRED'; ward: WardProfile };
