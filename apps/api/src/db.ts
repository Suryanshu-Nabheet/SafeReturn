import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type {
  AlertEvent,
  AlertSeverity,
  AlertStatus,
  AlertType,
  DeviceContextSnapshot,
  LocationPoint,
  SafeZone,
  User,
  UserRole,
  WardCategory,
  WardProfile,
} from '@safereturn/shared';

export interface DbUser extends User {
  passwordHash: string;
}

export class AppDatabase {
  public readonly sqlite: DatabaseSync;

  constructor(dbPath: string = 'safereturn.db') {
    this.sqlite = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') {
      this.sqlite.exec('PRAGMA journal_mode = WAL;');
    }
    this.sqlite.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        phone TEXT NOT NULL,
        role TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS wards (
        id TEXT PRIMARY KEY,
        guardian_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        ward_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        device_id TEXT,
        full_name TEXT NOT NULL,
        category TEXT NOT NULL,
        age INTEGER,
        phone TEXT NOT NULL,
        photo_url TEXT,
        medical_notes TEXT,
        blood_group TEXT,
        manual_imei TEXT,
        device_model TEXT,
        home_address TEXT,
        home_latitude REAL,
        home_longitude REAL,
        emergency_contact_name TEXT,
        emergency_contact_phone TEXT,
        pairing_code TEXT UNIQUE,
        pairing_expires_at TEXT,
        paired_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS locations (
        id TEXT PRIMARY KEY,
        ward_id TEXT NOT NULL REFERENCES wards(id) ON DELETE CASCADE,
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

      CREATE INDEX IF NOT EXISTS idx_locations_ward_recorded
        ON locations(ward_id, recorded_at DESC);

      CREATE TABLE IF NOT EXISTS safe_zones (
        id TEXT PRIMARY KEY,
        ward_id TEXT NOT NULL REFERENCES wards(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        radius_meters REAL NOT NULL,
        notify_on_exit INTEGER NOT NULL DEFAULT 1,
        notify_on_enter INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS zone_states (
        ward_id TEXT NOT NULL REFERENCES wards(id) ON DELETE CASCADE,
        zone_id TEXT NOT NULL REFERENCES safe_zones(id) ON DELETE CASCADE,
        is_inside INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (ward_id, zone_id)
      );

      CREATE TABLE IF NOT EXISTS alerts (
        id TEXT PRIMARY KEY,
        ward_id TEXT NOT NULL REFERENCES wards(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        latitude REAL,
        longitude REAL,
        battery_level REAL,
        metadata_json TEXT,
        created_at TEXT NOT NULL,
        acknowledged_at TEXT,
        resolved_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_alerts_ward_created
        ON alerts(ward_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS share_links (
        token TEXT PRIMARY KEY,
        ward_id TEXT NOT NULL REFERENCES wards(id) ON DELETE CASCADE,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS device_contexts (
        ward_id TEXT PRIMARY KEY REFERENCES wards(id) ON DELETE CASCADE,
        platform TEXT NOT NULL,
        os_version TEXT,
        device_model TEXT,
        network_type TEXT,
        app_state TEXT NOT NULL,
        call_log_supported INTEGER NOT NULL DEFAULT 0,
        usage_stats_supported INTEGER NOT NULL DEFAULT 0,
        recent_calls_json TEXT NOT NULL,
        recent_apps_json TEXT NOT NULL,
        recorded_at TEXT NOT NULL,
        received_at TEXT NOT NULL
      );
    `);
  }

  close(): void {
    this.sqlite.close();
  }

  // --- Users ---
  createUser(input: {
    name: string;
    email: string;
    phone: string;
    role: UserRole;
    passwordHash: string;
  }): DbUser {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    this.sqlite
      .prepare(
        `INSERT INTO users (id, name, email, phone, role, password_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.name, input.email, input.phone, input.role, input.passwordHash, createdAt);
    return {
      id,
      name: input.name,
      email: input.email,
      phone: input.phone,
      role: input.role,
      passwordHash: input.passwordHash,
      createdAt,
    };
  }

  findUserByEmail(email: string): DbUser | null {
    const row = this.sqlite
      .prepare(`SELECT * FROM users WHERE email = ?`)
      .get(email) as Record<string, unknown> | undefined;
    return row ? this.mapUser(row) : null;
  }

  findUserById(id: string): DbUser | null {
    const row = this.sqlite
      .prepare(`SELECT * FROM users WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapUser(row) : null;
  }

  // --- Wards ---
  createWard(input: {
    guardianId: string;
    fullName: string;
    category: WardCategory;
    age?: number | null;
    phone: string;
    photoUrl?: string | null;
    medicalNotes?: string | null;
    bloodGroup?: string | null;
    manualImei?: string | null;
    deviceModel?: string | null;
    homeAddress?: string | null;
    homeLatitude?: number | null;
    homeLongitude?: number | null;
    emergencyContactName?: string | null;
    emergencyContactPhone?: string | null;
    pairingCode: string;
    pairingExpiresAt: string;
  }): WardProfile {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.sqlite
      .prepare(
        `INSERT INTO wards (
          id, guardian_id, full_name, category, age, phone, photo_url,
          medical_notes, blood_group, manual_imei, device_model,
          home_address, home_latitude, home_longitude,
          emergency_contact_name, emergency_contact_phone,
          pairing_code, pairing_expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.guardianId,
        input.fullName,
        input.category,
        input.age ?? null,
        input.phone,
        input.photoUrl ?? null,
        input.medicalNotes ?? null,
        input.bloodGroup ?? null,
        input.manualImei ?? null,
        input.deviceModel ?? null,
        input.homeAddress ?? null,
        input.homeLatitude ?? null,
        input.homeLongitude ?? null,
        input.emergencyContactName ?? null,
        input.emergencyContactPhone ?? null,
        input.pairingCode,
        input.pairingExpiresAt,
        now,
        now
      );

    const created = this.findWardById(id);
    if (!created) throw new Error('Failed to retrieve created ward');
    return created;
  }

  findWardById(id: string): WardProfile | null {
    const row = this.sqlite
      .prepare(`SELECT * FROM wards WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapWard(row) : null;
  }

  findWardsByGuardianId(guardianId: string): WardProfile[] {
    const rows = this.sqlite
      .prepare(`SELECT * FROM wards WHERE guardian_id = ? ORDER BY created_at ASC`)
      .all(guardianId) as Record<string, unknown>[];
    return rows.map((r) => this.mapWard(r));
  }

  findWardByPairingCode(code: string): WardProfile | null {
    const row = this.sqlite
      .prepare(`SELECT * FROM wards WHERE pairing_code = ?`)
      .get(code) as Record<string, unknown> | undefined;
    return row ? this.mapWard(row) : null;
  }

  updateWardPairingCode(wardId: string, pairingCode: string, pairingExpiresAt: string): WardProfile | null {
    const now = new Date().toISOString();
    this.sqlite
      .prepare(
        `UPDATE wards SET pairing_code = ?, pairing_expires_at = ?, updated_at = ? WHERE id = ?`
      )
      .run(pairingCode, pairingExpiresAt, now, wardId);
    return this.findWardById(wardId);
  }

  completeWardPairing(
    wardId: string,
    deviceId: string,
    deviceModel?: string | null,
    wardUserId?: string | null
  ): WardProfile | null {
    const now = new Date().toISOString();
    this.sqlite
      .prepare(
        `UPDATE wards
         SET device_id = ?,
             device_model = COALESCE(?, device_model),
             ward_user_id = COALESCE(?, ward_user_id),
             pairing_code = NULL,
             pairing_expires_at = NULL,
             paired_at = ?,
             updated_at = ?
         WHERE id = ?`
      )
      .run(deviceId, deviceModel ?? null, wardUserId ?? null, now, now, wardId);
    return this.findWardById(wardId);
  }

  updateWardProfile(
    wardId: string,
    patch: Partial<{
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
    }>
  ): WardProfile | null {
    const existing = this.findWardById(wardId);
    if (!existing) return null;

    const now = new Date().toISOString();
    this.sqlite
      .prepare(
        `UPDATE wards SET
          full_name = ?,
          category = ?,
          age = ?,
          phone = ?,
          photo_url = ?,
          medical_notes = ?,
          blood_group = ?,
          manual_imei = ?,
          device_model = ?,
          home_address = ?,
          home_latitude = ?,
          home_longitude = ?,
          emergency_contact_name = ?,
          emergency_contact_phone = ?,
          updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.fullName ?? existing.fullName,
        patch.category ?? existing.category,
        patch.age !== undefined ? patch.age : existing.age,
        patch.phone ?? existing.phone,
        patch.photoUrl !== undefined ? patch.photoUrl : existing.photoUrl,
        patch.medicalNotes !== undefined ? patch.medicalNotes : existing.medicalNotes,
        patch.bloodGroup !== undefined ? patch.bloodGroup : existing.bloodGroup,
        patch.manualImei !== undefined ? patch.manualImei : existing.manualImei,
        patch.deviceModel !== undefined ? patch.deviceModel : existing.deviceModel,
        patch.homeAddress !== undefined ? patch.homeAddress : existing.homeAddress,
        patch.homeLatitude !== undefined ? patch.homeLatitude : existing.homeLatitude,
        patch.homeLongitude !== undefined ? patch.homeLongitude : existing.homeLongitude,
        patch.emergencyContactName !== undefined
          ? patch.emergencyContactName
          : existing.emergencyContactName,
        patch.emergencyContactPhone !== undefined
          ? patch.emergencyContactPhone
          : existing.emergencyContactPhone,
        now,
        wardId
      );

    return this.findWardById(wardId);
  }

  // --- Locations ---
  insertLocation(point: Omit<LocationPoint, 'id' | 'receivedAt'>): LocationPoint {
    const id = randomUUID();
    const receivedAt = new Date().toISOString();
    this.sqlite
      .prepare(
        `INSERT INTO locations (
          id, ward_id, latitude, longitude, accuracy_meters, altitude_meters,
          speed_mps, heading_degrees, battery_level, is_charging, gps_enabled,
          permission_state, network_type, is_dying_wish, is_moving, recorded_at, received_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        point.wardId,
        point.latitude,
        point.longitude,
        point.accuracyMeters ?? null,
        point.altitudeMeters ?? null,
        point.speedMps ?? null,
        point.headingDegrees ?? null,
        point.batteryLevel ?? null,
        point.isCharging === null || point.isCharging === undefined ? null : point.isCharging ? 1 : 0,
        point.gpsEnabled ? 1 : 0,
        point.permissionState,
        point.networkType ?? null,
        point.isDyingWish ? 1 : 0,
        point.isMoving === null || point.isMoving === undefined ? null : point.isMoving ? 1 : 0,
        point.recordedAt,
        receivedAt
      );
    return { ...point, id, receivedAt };
  }

  getLatestLocation(wardId: string): LocationPoint | null {
    const row = this.sqlite
      .prepare(
        `SELECT * FROM locations WHERE ward_id = ? ORDER BY recorded_at DESC LIMIT 1`
      )
      .get(wardId) as Record<string, unknown> | undefined;
    return row ? this.mapLocation(row) : null;
  }

  getLocationHistory(wardId: string, limit: number = 100): LocationPoint[] {
    const rows = this.sqlite
      .prepare(
        `SELECT * FROM locations WHERE ward_id = ? ORDER BY recorded_at DESC LIMIT ?`
      )
      .all(wardId, limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapLocation(r));
  }

  // --- Safe Zones ---
  createSafeZone(input: {
    wardId: string;
    name: string;
    latitude: number;
    longitude: number;
    radiusMeters: number;
    notifyOnExit: boolean;
    notifyOnEnter: boolean;
  }): SafeZone {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    this.sqlite
      .prepare(
        `INSERT INTO safe_zones (
          id, ward_id, name, latitude, longitude, radius_meters,
          notify_on_exit, notify_on_enter, active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(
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
    return this.findSafeZoneById(id)!;
  }

  findSafeZoneById(id: string): SafeZone | null {
    const row = this.sqlite
      .prepare(`SELECT * FROM safe_zones WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapSafeZone(row) : null;
  }

  getSafeZonesForWard(wardId: string): SafeZone[] {
    const rows = this.sqlite
      .prepare(`SELECT * FROM safe_zones WHERE ward_id = ? AND active = 1 ORDER BY created_at ASC`)
      .all(wardId) as Record<string, unknown>[];
    return rows.map((r) => this.mapSafeZone(r));
  }

  deleteSafeZone(zoneId: string): boolean {
    const result = this.sqlite
      .prepare(`DELETE FROM safe_zones WHERE id = ?`)
      .run(zoneId);
    return Number(result.changes) > 0;
  }

  getZoneState(wardId: string, zoneId: string): boolean | null {
    const row = this.sqlite
      .prepare(`SELECT is_inside FROM zone_states WHERE ward_id = ? AND zone_id = ?`)
      .get(wardId, zoneId) as { is_inside: number } | undefined;
    return row ? row.is_inside === 1 : null;
  }

  upsertZoneState(wardId: string, zoneId: string, isInside: boolean): void {
    const now = new Date().toISOString();
    this.sqlite
      .prepare(
        `INSERT INTO zone_states (ward_id, zone_id, is_inside, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(ward_id, zone_id)
         DO UPDATE SET is_inside = excluded.is_inside, updated_at = excluded.updated_at`
      )
      .run(wardId, zoneId, isInside ? 1 : 0, now);
  }

  // --- Alerts ---
  createAlert(input: {
    wardId: string;
    type: AlertType;
    severity: AlertSeverity;
    title: string;
    message: string;
    latitude?: number | null;
    longitude?: number | null;
    batteryLevel?: number | null;
    metadata?: Record<string, unknown> | null;
  }): AlertEvent {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    this.sqlite
      .prepare(
        `INSERT INTO alerts (
          id, ward_id, type, severity, status, title, message,
          latitude, longitude, battery_level, metadata_json, created_at
        ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.wardId,
        input.type,
        input.severity,
        input.title,
        input.message,
        input.latitude ?? null,
        input.longitude ?? null,
        input.batteryLevel ?? null,
        input.metadata ? JSON.stringify(input.metadata) : null,
        createdAt
      );
    return this.findAlertById(id)!;
  }

  findAlertById(id: string): AlertEvent | null {
    const row = this.sqlite
      .prepare(`SELECT * FROM alerts WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapAlert(row) : null;
  }

  findRecentActiveAlertByType(
    wardId: string,
    type: AlertType,
    withinMinutes: number
  ): AlertEvent | null {
    const cutoff = new Date(Date.now() - withinMinutes * 60_000).toISOString();
    const row = this.sqlite
      .prepare(
        `SELECT * FROM alerts
         WHERE ward_id = ? AND type = ? AND status = 'active' AND created_at >= ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(wardId, type, cutoff) as Record<string, unknown> | undefined;
    return row ? this.mapAlert(row) : null;
  }

  getAlertsForWard(wardId: string, limit: number = 50): AlertEvent[] {
    const rows = this.sqlite
      .prepare(`SELECT * FROM alerts WHERE ward_id = ? ORDER BY created_at DESC LIMIT ?`)
      .all(wardId, limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapAlert(r));
  }

  getActiveAlertsForGuardian(guardianId: string): AlertEvent[] {
    const rows = this.sqlite
      .prepare(
        `SELECT a.* FROM alerts a
         JOIN wards w ON w.id = a.ward_id
         WHERE w.guardian_id = ? AND a.status != 'resolved'
         ORDER BY a.created_at DESC`
      )
      .all(guardianId) as Record<string, unknown>[];
    return rows.map((r) => this.mapAlert(r));
  }

  updateAlertStatus(alertId: string, status: AlertStatus): AlertEvent | null {
    const now = new Date().toISOString();
    if (status === 'acknowledged') {
      this.sqlite
        .prepare(`UPDATE alerts SET status = 'acknowledged', acknowledged_at = ? WHERE id = ?`)
        .run(now, alertId);
    } else if (status === 'resolved') {
      this.sqlite
        .prepare(
          `UPDATE alerts
           SET status = 'resolved',
               acknowledged_at = COALESCE(acknowledged_at, ?),
               resolved_at = ?
           WHERE id = ?`
        )
        .run(now, now, alertId);
    } else {
      this.sqlite
        .prepare(`UPDATE alerts SET status = ? WHERE id = ?`)
        .run(status, alertId);
    }
    return this.findAlertById(alertId);
  }

  // --- Share Links ---
  createShareLink(wardId: string, createdBy: string, ttlHours: number): {
    token: string;
    wardId: string;
    expiresAt: string;
  } {
    const token = randomUUID().replace(/-/g, '');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlHours * 3600 * 1000).toISOString();
    this.sqlite
      .prepare(
        `INSERT INTO share_links (token, ward_id, created_by, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(token, wardId, createdBy, expiresAt, now.toISOString());
    return { token, wardId, expiresAt };
  }

  findShareLink(token: string): {
    token: string;
    wardId: string;
    createdBy: string;
    expiresAt: string;
  } | null {
    const row = this.sqlite
      .prepare(`SELECT * FROM share_links WHERE token = ?`)
      .get(token) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      token: String(row.token),
      wardId: String(row.ward_id),
      createdBy: String(row.created_by),
      expiresAt: String(row.expires_at),
    };
  }

  // --- Device Context ---
  upsertDeviceContext(
    input: Omit<DeviceContextSnapshot, 'id' | 'receivedAt'>
  ): DeviceContextSnapshot {
    const receivedAt = new Date().toISOString();
    this.sqlite
      .prepare(
        `INSERT INTO device_contexts (
          ward_id, platform, os_version, device_model, network_type, app_state,
          call_log_supported, usage_stats_supported, recent_calls_json, recent_apps_json,
          recorded_at, received_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(ward_id) DO UPDATE SET
          platform = excluded.platform,
          os_version = excluded.os_version,
          device_model = excluded.device_model,
          network_type = excluded.network_type,
          app_state = excluded.app_state,
          call_log_supported = excluded.call_log_supported,
          usage_stats_supported = excluded.usage_stats_supported,
          recent_calls_json = excluded.recent_calls_json,
          recent_apps_json = excluded.recent_apps_json,
          recorded_at = excluded.recorded_at,
          received_at = excluded.received_at`
      )
      .run(
        input.wardId,
        input.platform,
        input.osVersion ?? null,
        input.deviceModel ?? null,
        input.networkType ?? null,
        input.appState,
        input.callLogSupported ? 1 : 0,
        input.usageStatsSupported ? 1 : 0,
        JSON.stringify(input.recentCalls),
        JSON.stringify(input.recentApps),
        input.recordedAt,
        receivedAt
      );
    return { ...input, id: input.wardId, receivedAt };
  }

  getLatestDeviceContext(wardId: string): DeviceContextSnapshot | null {
    const row = this.sqlite
      .prepare(`SELECT * FROM device_contexts WHERE ward_id = ?`)
      .get(wardId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.ward_id),
      wardId: String(row.ward_id),
      platform: row.platform as DeviceContextSnapshot['platform'],
      osVersion: row.os_version ? String(row.os_version) : null,
      deviceModel: row.device_model ? String(row.device_model) : null,
      networkType: row.network_type ? String(row.network_type) : null,
      appState: row.app_state as DeviceContextSnapshot['appState'],
      callLogSupported: Number(row.call_log_supported) === 1,
      usageStatsSupported: Number(row.usage_stats_supported) === 1,
      recentCalls: JSON.parse(String(row.recent_calls_json)),
      recentApps: JSON.parse(String(row.recent_apps_json)),
      recordedAt: String(row.recorded_at),
      receivedAt: String(row.received_at),
    };
  }

  // --- Row Mappers ---
  private mapUser(r: Record<string, unknown>): DbUser {
    return {
      id: String(r.id),
      name: String(r.name),
      email: String(r.email),
      phone: String(r.phone),
      role: r.role as UserRole,
      passwordHash: String(r.password_hash),
      createdAt: String(r.created_at),
    };
  }

  private mapWard(r: Record<string, unknown>): WardProfile {
    return {
      id: String(r.id),
      guardianId: String(r.guardian_id),
      wardUserId: r.ward_user_id ? String(r.ward_user_id) : null,
      deviceId: r.device_id ? String(r.device_id) : null,
      fullName: String(r.full_name),
      category: r.category as WardCategory,
      age: r.age !== null && r.age !== undefined ? Number(r.age) : null,
      phone: String(r.phone),
      photoUrl: r.photo_url ? String(r.photo_url) : null,
      medicalNotes: r.medical_notes ? String(r.medical_notes) : null,
      bloodGroup: r.blood_group ? String(r.blood_group) : null,
      manualImei: r.manual_imei ? String(r.manual_imei) : null,
      deviceModel: r.device_model ? String(r.device_model) : null,
      homeAddress: r.home_address ? String(r.home_address) : null,
      homeLatitude: r.home_latitude !== null && r.home_latitude !== undefined ? Number(r.home_latitude) : null,
      homeLongitude: r.home_longitude !== null && r.home_longitude !== undefined ? Number(r.home_longitude) : null,
      emergencyContactName: r.emergency_contact_name ? String(r.emergency_contact_name) : null,
      emergencyContactPhone: r.emergency_contact_phone ? String(r.emergency_contact_phone) : null,
      pairingCode: r.pairing_code ? String(r.pairing_code) : null,
      pairingExpiresAt: r.pairing_expires_at ? String(r.pairing_expires_at) : null,
      pairedAt: r.paired_at ? String(r.paired_at) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  private mapLocation(r: Record<string, unknown>): LocationPoint {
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

  private mapSafeZone(r: Record<string, unknown>): SafeZone {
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

  private mapAlert(r: Record<string, unknown>): AlertEvent {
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
      metadata: r.metadata_json ? (JSON.parse(String(r.metadata_json)) as Record<string, unknown>) : null,
      createdAt: String(r.created_at),
      acknowledgedAt: r.acknowledged_at ? String(r.acknowledged_at) : null,
      resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
    };
  }
}
