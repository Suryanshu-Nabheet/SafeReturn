import type { FastifyInstance } from 'fastify';
import {
  deviceContextSchema,
  isInsideSafeZone,
  telemetryBatchSchema,
  type AlertEvent,
  type LocationPoint,
  type WardProfile,
} from '@safereturn/shared';
import type { AppDatabase } from '../db.js';
import { createAuthGuard } from '../auth.js';
import { canAccessWard } from '../helpers.js';
import type { GuardianWsHub } from '../ws.js';

export function registerTelemetryRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  wsHub: GuardianWsHub,
  secret: string
): void {
  const authenticate = createAuthGuard(secret);

  app.post('/api/telemetry/batch', { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = telemetryBatchSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid telemetry payload', details: parsed.error.flatten() });
    }

    // Sort chronologically so geofence transitions evaluate in real time order
    const points = [...parsed.data.points].sort(
      (a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime()
    );

    const wardCache = new Map<string, WardProfile>();
    const savedLocations: LocationPoint[] = [];
    const generatedAlerts: AlertEvent[] = [];

    for (const pt of points) {
      let ward = wardCache.get(pt.wardId);
      if (!ward) {
        const found = db.findWardById(pt.wardId);
        if (!found) {
          return reply.status(404).send({ error: `Ward ${pt.wardId} not found` });
        }
        if (!canAccessWard(request.auth!, found)) {
          return reply.status(403).send({ error: `Forbidden for ward ${pt.wardId}` });
        }
        ward = found;
        wardCache.set(pt.wardId, found);
      }

      const saved = db.insertLocation({
        wardId: pt.wardId,
        latitude: pt.latitude,
        longitude: pt.longitude,
        accuracyMeters: pt.accuracyMeters ?? null,
        altitudeMeters: pt.altitudeMeters ?? null,
        speedMps: pt.speedMps ?? null,
        headingDegrees: pt.headingDegrees ?? null,
        batteryLevel: pt.batteryLevel ?? null,
        isCharging: pt.isCharging ?? null,
        gpsEnabled: pt.gpsEnabled,
        permissionState: pt.permissionState,
        networkType: pt.networkType ?? null,
        isDyingWish: pt.isDyingWish,
        isMoving: pt.isMoving ?? null,
        recordedAt: pt.recordedAt,
      });
      savedLocations.push(saved);

      wsHub.broadcastToGuardian(ward.guardianId, {
        type: 'LOCATION_UPDATE',
        wardId: ward.id,
        location: saved,
      });

      // 1. Evaluate Safe Zones (Geofences)
      const zones = db.getSafeZonesForWard(ward.id);
      for (const zone of zones) {
        const nowInside = isInsideSafeZone(saved.latitude, saved.longitude, zone);
        const prevInside = db.getZoneState(ward.id, zone.id);
        db.upsertZoneState(ward.id, zone.id, nowInside);

        if (prevInside === true && !nowInside && zone.notifyOnExit) {
          const alert = db.createAlert({
            wardId: ward.id,
            type: 'ZONE_EXIT',
            severity: 'high',
            title: `${ward.fullName} left ${zone.name}`,
            message: `${ward.fullName} exited Safe Zone "${zone.name}" at ${saved.recordedAt}.`,
            latitude: saved.latitude,
            longitude: saved.longitude,
            batteryLevel: saved.batteryLevel,
            metadata: { zoneId: zone.id, zoneName: zone.name },
          });
          generatedAlerts.push(alert);
          wsHub.broadcastToGuardian(ward.guardianId, { type: 'ALERT_CREATED', alert });
        } else if (prevInside === false && nowInside && zone.notifyOnEnter) {
          const alert = db.createAlert({
            wardId: ward.id,
            type: 'ZONE_ENTER',
            severity: 'info',
            title: `${ward.fullName} arrived at ${zone.name}`,
            message: `${ward.fullName} entered Safe Zone "${zone.name}" at ${saved.recordedAt}.`,
            latitude: saved.latitude,
            longitude: saved.longitude,
            batteryLevel: saved.batteryLevel,
            metadata: { zoneId: zone.id, zoneName: zone.name },
          });
          generatedAlerts.push(alert);
          wsHub.broadcastToGuardian(ward.guardianId, { type: 'ALERT_CREATED', alert });
        }
      }

      // 2. Evaluate Dying Wish / Low Battery (<= 10% and not charging)
      const isCriticallyLow =
        saved.isDyingWish ||
        (saved.batteryLevel !== null && saved.batteryLevel <= 10 && saved.isCharging !== true);

      if (isCriticallyLow) {
        const recent = db.findRecentActiveAlertByType(ward.id, 'LOW_BATTERY_DYING_WISH', 20);
        if (!recent) {
          const pct = saved.batteryLevel !== null ? `${Math.round(saved.batteryLevel)}%` : 'critical';
          const alert = db.createAlert({
            wardId: ward.id,
            type: 'LOW_BATTERY_DYING_WISH',
            severity: 'critical',
            title: `${ward.fullName}'s phone battery is critically low (${pct})`,
            message: `Final known location saved before possible shutdown.`,
            latitude: saved.latitude,
            longitude: saved.longitude,
            batteryLevel: saved.batteryLevel,
            metadata: { isDyingWish: saved.isDyingWish },
          });
          generatedAlerts.push(alert);
          wsHub.broadcastToGuardian(ward.guardianId, { type: 'ALERT_CREATED', alert });
        }
      }

      // 3. Evaluate GPS Disabled / Permission Revoked
      if (!saved.gpsEnabled || saved.permissionState === 'denied') {
        const recent = db.findRecentActiveAlertByType(ward.id, 'GPS_DISABLED', 15);
        if (!recent) {
          const alert = db.createAlert({
            wardId: ward.id,
            type: 'GPS_DISABLED',
            severity: 'high',
            title: `Location turned off on ${ward.fullName}'s phone`,
            message: `GPS or Always-On Location permission was disabled. Showing last recorded fix.`,
            latitude: saved.latitude,
            longitude: saved.longitude,
            batteryLevel: saved.batteryLevel,
            metadata: { permissionState: saved.permissionState, gpsEnabled: saved.gpsEnabled },
          });
          generatedAlerts.push(alert);
          wsHub.broadcastToGuardian(ward.guardianId, { type: 'ALERT_CREATED', alert });
        }
      }
    }

    return reply.status(201).send({
      ingested: savedLocations.length,
      alertsCreated: generatedAlerts.length,
      alerts: generatedAlerts,
    });
  });

  // Upload Ward device context snapshot (network, OS, recent calls/apps if supported)
  app.post('/api/telemetry/device-context', { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = deviceContextSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid device context', details: parsed.error.flatten() });
    }

    const ward = db.findWardById(parsed.data.wardId);
    if (!ward) return reply.status(404).send({ error: 'Ward not found' });
    if (!canAccessWard(request.auth!, ward)) {
      return reply.status(403).send({ error: 'Forbidden' });
    }

    const saved = db.upsertDeviceContext({
      wardId: parsed.data.wardId,
      platform: parsed.data.platform,
      osVersion: parsed.data.osVersion ?? null,
      deviceModel: parsed.data.deviceModel ?? null,
      networkType: parsed.data.networkType ?? null,
      appState: parsed.data.appState,
      callLogSupported: parsed.data.callLogSupported,
      usageStatsSupported: parsed.data.usageStatsSupported,
      recentCalls: parsed.data.recentCalls.map((c) => ({
        contactLabel: c.contactLabel,
        direction: c.direction,
        occurredAt: c.occurredAt,
        durationSeconds: c.durationSeconds ?? null,
      })),
      recentApps: parsed.data.recentApps,
      recordedAt: parsed.data.recordedAt,
    });

    wsHub.broadcastToGuardian(ward.guardianId, {
      type: 'DEVICE_CONTEXT_UPDATE',
      wardId: ward.id,
      context: saved,
    });

    return reply.status(201).send({ context: saved });
  });

  app.get<{ Params: { wardId: string } }>(
    '/api/wards/:wardId/context',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const ward = db.findWardById(request.params.wardId);
      if (!ward) return reply.status(404).send({ error: 'Ward not found' });
      if (!canAccessWard(request.auth!, ward)) {
        return reply.status(403).send({ error: 'Forbidden' });
      }
      return reply.send({ context: db.getLatestDeviceContext(ward.id) });
    }
  );
}
