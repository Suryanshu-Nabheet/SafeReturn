import * as SQLite from 'expo-sqlite';
import {
  isInsideSafeZone,
  type AlertEvent,
  type AlertSeverity,
  type AlertStatus,
  type AlertType,
  type DeviceContextSnapshot,
  type LocationPoint,
  type SafeZone,
  type WardCategory,
  type WardLiveStatus,
  type WardProfile,
} from '@safereturn/shared';
import type { QueuedLocationInput } from './offlineQueue';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

function randomId(): string {
  const chars = 'abcdef0123456789';
  let out = '';
  for (let i = 0; i < 24; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync('safereturn_local.db');
      await db.execAsync(`
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS local_wards (
          id TEXT PRIMARY KEY,
          full_name TEXT NOT NULL,
          category TEXT NOT NULL,
          age INTEGER,
          phone TEXT NOT NULL,
          medical_notes TEXT,
          blood_group TEXT,
          manual_imei TEXT,
          device_model TEXT,
          device_id TEXT,
          home_address TEXT,
          home_latitude REAL,
          home_longitude REAL,
          pairing_code TEXT NOT NULL,
          paired_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS local_locations (
          id TEXT PRIMARY KEY,
          ward_id TEXT NOT NULL REFERENCES local_wards(id) ON DELETE CASCADE,
          latitude REAL NOT NULL,
          longitude REAL NOT NULL,
          accuracy_meters REAL,
          altitude_meters REAL,
          speed_mps REAL,
          heading_degrees REAL,
          battery_level REAL,
          is_charging INTEGER,
          gps_enabled INTEGER NOT NULL,
          permission_state TEXT NOT NULL,
          network_type TEXT,
          is_dying_wish INTEGER NOT NULL DEFAULT 0,
          is_moving INTEGER,
          recorded_at TEXT NOT NULL,
          received_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_local_loc_ward_time
          ON local_locations(ward_id, recorded_at DESC);

        CREATE TABLE IF NOT EXISTS local_safe_zones (
          id TEXT PRIMARY KEY,
          ward_id TEXT NOT NULL REFERENCES local_wards(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          latitude REAL NOT NULL,
          longitude REAL NOT NULL,
          radius_meters REAL NOT NULL,
          notify_on_exit INTEGER NOT NULL DEFAULT 1,
          notify_on_enter INTEGER NOT NULL DEFAULT 0,
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS local_zone_states (
          ward_id TEXT NOT NULL REFERENCES local_wards(id) ON DELETE CASCADE,
          zone_id TEXT NOT NULL REFERENCES local_safe_zones(id) ON DELETE CASCADE,
          is_inside INTEGER NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (ward_id, zone_id)
        );

        CREATE TABLE IF NOT EXISTS local_alerts (
          id TEXT PRIMARY KEY,
          ward_id TEXT NOT NULL REFERENCES local_wards(id) ON DELETE CASCADE,
          type TEXT NOT NULL,
          severity TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          title TEXT NOT NULL,
          message TEXT NOT NULL,
          latitude REAL,
          longitude REAL,
          battery_level REAL,
          created_at TEXT NOT NULL,
          acknowledged_at TEXT,
          resolved_at TEXT
        );

        CREATE TABLE IF NOT EXISTS local_device_contexts (
          ward_id TEXT PRIMARY KEY REFERENCES local_wards(id) ON DELETE CASCADE,
          payload_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS seen_relay_ids (
          relay_id TEXT PRIMARY KEY,
          seen_at TEXT NOT NULL
        );
      `);
      return db;
    })();
  }
  return dbPromise;
}

export async function markRelaySeenIfNew(relayId: string): Promise<boolean> {
  const db = await getDb();
  const existing = await db.getFirstAsync<{ relay_id: string }>(
    'SELECT relay_id FROM seen_relay_ids WHERE relay_id = ?',
    relayId
  );
  if (existing) return false;
  await db.runAsync(
    'INSERT INTO seen_relay_ids (relay_id, seen_at) VALUES (?, ?)',
    relayId,
    new Date().toISOString()
  );
  return true;
}

export async function createLocalWard(input: {
  fullName: string;
  category: WardCategory;
  age?: number | null;
  phone: string;
  medicalNotes?: string | null;
  bloodGroup?: string | null;
  manualImei?: string | null;
  homeAddress?: string | null;
  homeLatitude?: number | null;
  homeLongitude?: number | null;
  pairingCode: string;
}): Promise<WardProfile> {
  const db = await getDb();
  const id = randomId();
  const now = new Date().toISOString();
  await db.runAsync(
    `INSERT INTO local_wards (
      id, full_name, category, age, phone, medical_notes, blood_group,
      manual_imei, home_address, home_latitude, home_longitude,
      pairing_code, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.fullName,
    input.category,
    input.age ?? null,
    input.phone,
    input.medicalNotes ?? null,
    input.bloodGroup ?? null,
    input.manualImei ?? null,
    input.homeAddress ?? null,
    input.homeLatitude ?? null,
    input.homeLongitude ?? null,
    input.pairingCode,
    now,
    now
  );

  if (input.homeLatitude !== null && input.homeLatitude !== undefined && input.homeLongitude !== null && input.homeLongitude !== undefined) {
    await createLocalSafeZone({
      wardId: id,
      name: 'Home',
      latitude: input.homeLatitude,
      longitude: input.homeLongitude,
      radiusMeters: 150,
      notifyOnExit: true,
      notifyOnEnter: false,
    });
  }

  return (await getLocalWardById(id))!;
}

export async function getLocalWardById(id: string): Promise<WardProfile | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<Record<string, unknown>>(
    'SELECT * FROM local_wards WHERE id = ?',
    id
  );
  return row ? mapWard(row) : null;
}

export async function markLocalWardPaired(
  wardId: string,
  deviceId: string,
  deviceModel: string
): Promise<void> {
  const db = await getDb();
  const now = new Date().toISOString();
  await db.runAsync(
    `UPDATE local_wards SET device_id = ?, device_model = ?, paired_at = COALESCE(paired_at, ?), updated_at = ? WHERE id = ?`,
    deviceId,
    deviceModel,
    now,
    now,
    wardId
  );
}

export async function deleteLocalWard(wardId: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM local_wards WHERE id = ?', wardId);
}

export async function createLocalSafeZone(input: {
  wardId: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  notifyOnExit: boolean;
  notifyOnEnter: boolean;
}): Promise<SafeZone> {
  const db = await getDb();
  const id = randomId();
  const createdAt = new Date().toISOString();
  await db.runAsync(
    `INSERT INTO local_safe_zones (id, ward_id, name, latitude, longitude, radius_meters, notify_on_exit, notify_on_enter, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    id,
    input.wardId,
    input.name,
    input.latitude,
    input.longitude,
    input.radiusMeters,
    input.notifyOnExit ? 1 : 0,
    input.notifyOnEnter ? 1 : 0,
    createdAt
  );
  return {
    id,
    wardId: input.wardId,
    name: input.name,
    latitude: input.latitude,
    longitude: input.longitude,
    radiusMeters: input.radiusMeters,
    notifyOnExit: input.notifyOnExit,
    notifyOnEnter: input.notifyOnEnter,
    active: true,
    createdAt,
  };
}

export async function deleteLocalSafeZone(zoneId: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM local_safe_zones WHERE id = ?', zoneId);
}

export async function getSafeZonesForLocalWard(wardId: string): Promise<SafeZone[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<Record<string, unknown>>(
    'SELECT * FROM local_safe_zones WHERE ward_id = ? AND active = 1 ORDER BY created_at ASC',
    wardId
  );
  return rows.map(mapSafeZone);
}

export async function insertLocalAlert(input: {
  wardId: string;
  type: AlertType;
  severity: AlertSeverity;
  title: string;
  message: string;
  latitude?: number | null;
  longitude?: number | null;
  batteryLevel?: number | null;
  createdAt?: string;
}): Promise<AlertEvent> {
  const db = await getDb();
  const id = randomId();
  const createdAt = input.createdAt ?? new Date().toISOString();
  await db.runAsync(
    `INSERT INTO local_alerts (id, ward_id, type, severity, status, title, message, latitude, longitude, battery_level, created_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
    id,
    input.wardId,
    input.type,
    input.severity,
    input.title,
    input.message,
    input.latitude ?? null,
    input.longitude ?? null,
    input.batteryLevel ?? null,
    createdAt
  );
  return {
    id,
    wardId: input.wardId,
    type: input.type,
    severity: input.severity,
    status: 'active',
    title: input.title,
    message: input.message,
    latitude: input.latitude ?? null,
    longitude: input.longitude ?? null,
    batteryLevel: input.batteryLevel ?? null,
    metadata: null,
    createdAt,
    acknowledgedAt: null,
    resolvedAt: null,
  };
}

export async function updateLocalAlertStatus(
  alertId: string,
  status: AlertStatus
): Promise<void> {
  const db = await getDb();
  const now = new Date().toISOString();
  if (status === 'acknowledged') {
    await db.runAsync(
      `UPDATE local_alerts SET status = 'acknowledged', acknowledged_at = ? WHERE id = ?`,
      now,
      alertId
    );
  } else {
    await db.runAsync(
      `UPDATE local_alerts SET status = 'resolved', acknowledged_at = COALESCE(acknowledged_at, ?), resolved_at = ? WHERE id = ?`,
      now,
      now,
      alertId
    );
  }
}

export async function listActiveLocalAlerts(): Promise<AlertEvent[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<Record<string, unknown>>(
    `SELECT * FROM local_alerts WHERE status != 'resolved' ORDER BY created_at DESC LIMIT 50`
  );
  return rows.map(mapAlert);
}

export async function upsertLocalDeviceContext(
  wardId: string,
  ctx: DeviceContextSnapshot
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO local_device_contexts (ward_id, payload_json) VALUES (?, ?)
     ON CONFLICT(ward_id) DO UPDATE SET payload_json = excluded.payload_json`,
    wardId,
    JSON.stringify({ ...ctx, wardId })
  );
}

export async function getLocalDeviceContext(
  wardId: string
): Promise<DeviceContextSnapshot | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ payload_json: string }>(
    'SELECT payload_json FROM local_device_contexts WHERE ward_id = ?',
    wardId
  );
  if (!row) return null;
  try {
    return JSON.parse(row.payload_json) as DeviceContextSnapshot;
  } catch {
    return null;
  }
}

export async function getLocalLocationHistory(
  wardId: string,
  limit: number = 24
): Promise<LocationPoint[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<Record<string, unknown>>(
    'SELECT * FROM local_locations WHERE ward_id = ? ORDER BY recorded_at DESC LIMIT ?',
    wardId,
    limit
  );
  return rows.map(mapLocation);
}

export async function ingestWardTelemetryBatch(
  ward: WardProfile,
  points: QueuedLocationInput[]
): Promise<void> {
  const db = await getDb();
  const sorted = [...points].sort(
    (a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime()
  );
  const zones = await getSafeZonesForLocalWard(ward.id);

  for (const pt of sorted) {
    const id = randomId();
    const receivedAt = new Date().toISOString();
    await db.runAsync(
      `INSERT INTO local_locations (
        id, ward_id, latitude, longitude, accuracy_meters, altitude_meters,
        speed_mps, heading_degrees, battery_level, is_charging, gps_enabled,
        permission_state, network_type, is_dying_wish, is_moving, recorded_at, received_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      ward.id,
      pt.latitude,
      pt.longitude,
      pt.accuracyMeters ?? null,
      pt.altitudeMeters ?? null,
      pt.speedMps ?? null,
      pt.headingDegrees ?? null,
      pt.batteryLevel ?? null,
      pt.isCharging === null || pt.isCharging === undefined ? null : pt.isCharging ? 1 : 0,
      pt.gpsEnabled ? 1 : 0,
      pt.permissionState,
      pt.networkType ?? null,
      pt.isDyingWish ? 1 : 0,
      pt.isMoving === null || pt.isMoving === undefined ? null : pt.isMoving ? 1 : 0,
      pt.recordedAt,
      receivedAt
    );

    // Evaluate Safe Zones locally
    for (const zone of zones) {
      const nowInside = isInsideSafeZone(pt.latitude, pt.longitude, zone);
      const stateRow = await db.getFirstAsync<{ is_inside: number }>(
        'SELECT is_inside FROM local_zone_states WHERE ward_id = ? AND zone_id = ?',
        ward.id,
        zone.id
      );
      const prevInside = stateRow ? stateRow.is_inside === 1 : null;
      await db.runAsync(
        `INSERT INTO local_zone_states (ward_id, zone_id, is_inside, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(ward_id, zone_id) DO UPDATE SET is_inside = excluded.is_inside, updated_at = excluded.updated_at`,
        ward.id,
        zone.id,
        nowInside ? 1 : 0,
        receivedAt
      );

      if (prevInside === true && !nowInside && zone.notifyOnExit) {
        await insertLocalAlert({
          wardId: ward.id,
          type: 'ZONE_EXIT',
          severity: 'high',
          title: `${ward.fullName} left ${zone.name}`,
          message: `Exited Safe Zone "${zone.name}" at ${new Date(pt.recordedAt).toLocaleTimeString()}.`,
          latitude: pt.latitude,
          longitude: pt.longitude,
          batteryLevel: pt.batteryLevel,
        });
      }
    }

    // Evaluate Dying Wish (<= 10% battery)
    if (pt.isDyingWish || (pt.batteryLevel !== null && pt.batteryLevel <= 10 && pt.isCharging !== true)) {
      const cutoff = new Date(Date.now() - 20 * 60_000).toISOString();
      const recent = await db.getFirstAsync<{ id: string }>(
        `SELECT id FROM local_alerts WHERE ward_id = ? AND type = 'LOW_BATTERY_DYING_WISH' AND status = 'active' AND created_at >= ?`,
        ward.id,
        cutoff
      );
      if (!recent) {
        await insertLocalAlert({
          wardId: ward.id,
          type: 'LOW_BATTERY_DYING_WISH',
          severity: 'critical',
          title: `${ward.fullName} battery critical (${pt.batteryLevel !== null ? `${Math.round(pt.batteryLevel)}%` : 'low'})`,
          message: 'Final location saved before possible shutdown.',
          latitude: pt.latitude,
          longitude: pt.longitude,
          batteryLevel: pt.batteryLevel,
        });
      }
    }
  }
}

export async function listLocalWardsWithStatus(): Promise<WardLiveStatus[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<Record<string, unknown>>(
    'SELECT * FROM local_wards ORDER BY created_at ASC'
  );
  const wards = rows.map(mapWard);
  const out: WardLiveStatus[] = [];

  for (const ward of wards) {
    const [history, safeZones, latestContext, activeAlerts] = await Promise.all([
      getLocalLocationHistory(ward.id, 1),
      getSafeZonesForLocalWard(ward.id),
      getLocalDeviceContext(ward.id),
      db.getFirstAsync<{ cnt: number }>(
        `SELECT COUNT(*) as cnt FROM local_alerts WHERE ward_id = ? AND status != 'resolved'`,
        ward.id
      ),
    ]);

    const latestLocation = history[0] ?? null;
    const currentSafeZoneNames = latestLocation
      ? safeZones
          .filter((z) => isInsideSafeZone(latestLocation.latitude, latestLocation.longitude, z))
          .map((z) => z.name)
      : [];

    out.push({
      ward,
      latestLocation,
      latestContext,
      activeAlertsCount: activeAlerts?.cnt ?? 0,
      safeZones,
      isInsideAnySafeZone: currentSafeZoneNames.length > 0,
      currentSafeZoneNames,
    });
  }

  return out;
}

function mapWard(r: Record<string, unknown>): WardProfile {
  return {
    id: String(r.id),
    guardianId: 'local-guardian',
    wardUserId: null,
    deviceId: r.device_id ? String(r.device_id) : null,
    fullName: String(r.full_name),
    category: r.category as WardCategory,
    age: r.age !== null && r.age !== undefined ? Number(r.age) : null,
    phone: String(r.phone),
    photoUrl: null,
    medicalNotes: r.medical_notes ? String(r.medical_notes) : null,
    bloodGroup: r.blood_group ? String(r.blood_group) : null,
    manualImei: r.manual_imei ? String(r.manual_imei) : null,
    deviceModel: r.device_model ? String(r.device_model) : null,
    homeAddress: r.home_address ? String(r.home_address) : null,
    homeLatitude: r.home_latitude !== null && r.home_latitude !== undefined ? Number(r.home_latitude) : null,
    homeLongitude: r.home_longitude !== null && r.home_longitude !== undefined ? Number(r.home_longitude) : null,
    emergencyContactName: null,
    emergencyContactPhone: null,
    pairingCode: String(r.pairing_code),
    pairingExpiresAt: null,
    pairedAt: r.paired_at ? String(r.paired_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapLocation(r: Record<string, unknown>): LocationPoint {
  return {
    id: String(r.id),
    wardId: String(r.ward_id),
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
    accuracyMeters: r.accuracy_meters !== null && r.accuracy_meters !== undefined ? Number(r.accuracy_meters) : null,
    altitudeMeters: r.altitude_meters !== null && r.altitude_meters !== undefined ? Number(r.altitude_meters) : null,
    speedMps: r.speed_mps !== null && r.speed_mps !== undefined ? Number(r.speed_mps) : null,
    headingDegrees: r.heading_degrees !== null && r.heading_degrees !== undefined ? Number(r.heading_degrees) : null,
    batteryLevel: r.battery_level !== null && r.battery_level !== undefined ? Number(r.battery_level) : null,
    isCharging: r.is_charging === null || r.is_charging === undefined ? null : Number(r.is_charging) === 1,
    gpsEnabled: Number(r.gps_enabled) === 1,
    permissionState: r.permission_state as LocationPoint['permissionState'],
    networkType: r.network_type ? String(r.network_type) : null,
    isDyingWish: Number(r.is_dying_wish) === 1,
    isMoving: r.is_moving === null || r.is_moving === undefined ? null : Number(r.is_moving) === 1,
    recordedAt: String(r.recorded_at),
    receivedAt: String(r.received_at),
  };
}

function mapSafeZone(r: Record<string, unknown>): SafeZone {
  return {
    id: String(r.id),
    wardId: String(r.ward_id),
    name: String(r.name),
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
    radiusMeters: Number(r.radius_meters),
    notifyOnExit: Number(r.notify_on_exit) === 1,
    notifyOnEnter: Number(r.notify_on_enter) === 1,
    active: Number(r.active) === 1,
    createdAt: String(r.created_at),
  };
}

function mapAlert(r: Record<string, unknown>): AlertEvent {
  return {
    id: String(r.id),
    wardId: String(r.ward_id),
    type: r.type as AlertType,
    severity: r.severity as AlertSeverity,
    status: r.status as AlertStatus,
    title: String(r.title),
    message: String(r.message),
    latitude: r.latitude !== null && r.latitude !== undefined ? Number(r.latitude) : null,
    longitude: r.longitude !== null && r.longitude !== undefined ? Number(r.longitude) : null,
    batteryLevel: r.battery_level !== null && r.battery_level !== undefined ? Number(r.battery_level) : null,
    metadata: null,
    createdAt: String(r.created_at),
    acknowledgedAt: r.acknowledged_at ? String(r.acknowledged_at) : null,
    resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
  };
}
