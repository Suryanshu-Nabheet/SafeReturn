import type { FastifyInstance } from 'fastify';
import { reportTamperSchema, triggerSosSchema } from '@safereturn/shared';
import type { AppDatabase } from '../db.js';
import { createAuthGuard } from '../auth.js';
import { canAccessWard, isGuardianOfWard } from '../helpers.js';
import type { GuardianWsHub } from '../ws.js';

export function registerAlertRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  wsHub: GuardianWsHub,
  secret: string
): void {
  const authenticate = createAuthGuard(secret);

  // List active alerts for the logged-in guardian
  app.get('/api/alerts', { preHandler: [authenticate] }, async (request, reply) => {
    const auth = request.auth!;
    if (auth.kind === 'user') {
      return reply.send({ alerts: db.getActiveAlertsForGuardian(auth.sub) });
    }
    return reply.send({ alerts: db.getAlertsForWard(auth.sub, 50) });
  });

  // Trigger emergency SOS from Ward phone
  app.post('/api/alerts/sos', { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = triggerSosSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid SOS request', details: parsed.error.flatten() });
    }

    const ward = db.findWardById(parsed.data.wardId);
    if (!ward) return reply.status(404).send({ error: 'Ward not found' });
    if (!canAccessWard(request.auth!, ward)) {
      return reply.status(403).send({ error: 'Forbidden' });
    }

    const latest = db.getLatestLocation(ward.id);
    const lat = parsed.data.latitude ?? latest?.latitude ?? null;
    const lon = parsed.data.longitude ?? latest?.longitude ?? null;

    const alert = db.createAlert({
      wardId: ward.id,
      type: 'SOS',
      severity: 'critical',
      title: `SOS EMERGENCY: ${ward.fullName} needs help!`,
      message:
        parsed.data.message ||
        `${ward.fullName} pressed the Emergency SOS button. Contact or track immediately.`,
      latitude: lat,
      longitude: lon,
      batteryLevel: parsed.data.batteryLevel ?? latest?.batteryLevel ?? null,
    });

    wsHub.broadcastToGuardian(ward.guardianId, { type: 'ALERT_CREATED', alert });
    return reply.status(201).send({ alert });
  });

  // Report device tamper / GPS turned off / shutdown imminent
  app.post('/api/alerts/tamper', { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = reportTamperSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid tamper report', details: parsed.error.flatten() });
    }

    const ward = db.findWardById(parsed.data.wardId);
    if (!ward) return reply.status(404).send({ error: 'Ward not found' });
    if (!canAccessWard(request.auth!, ward)) {
      return reply.status(403).send({ error: 'Forbidden' });
    }

    const latest = db.getLatestLocation(ward.id);
    const lat = parsed.data.latitude ?? latest?.latitude ?? null;
    const lon = parsed.data.longitude ?? latest?.longitude ?? null;

    const titleMap = {
      GPS_DISABLED: `GPS Disabled on ${ward.fullName}'s phone`,
      PERMISSION_REVOKED: `Location Permission Revoked on ${ward.fullName}'s phone`,
      LOW_BATTERY_DYING_WISH: `Critical Battery Dying Wish: ${ward.fullName}`,
      SHUTDOWN_DETECTED: `Phone Shutting Down: ${ward.fullName}`,
    } as const;

    const severity =
      parsed.data.type === 'LOW_BATTERY_DYING_WISH' || parsed.data.type === 'SHUTDOWN_DETECTED'
        ? 'critical'
        : 'high';

    const alert = db.createAlert({
      wardId: ward.id,
      type: parsed.data.type,
      severity,
      title: titleMap[parsed.data.type],
      message:
        parsed.data.details ||
        `Device health event (${parsed.data.type}) recorded with last known location.`,
      latitude: lat,
      longitude: lon,
      batteryLevel: parsed.data.batteryLevel ?? latest?.batteryLevel ?? null,
    });

    wsHub.broadcastToGuardian(ward.guardianId, { type: 'ALERT_CREATED', alert });
    return reply.status(201).send({ alert });
  });

  // Acknowledge or resolve an alert
  app.post<{ Params: { alertId: string }; Body: { status?: 'acknowledged' | 'resolved' } }>(
    '/api/alerts/:alertId/status',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const alert = db.findAlertById(request.params.alertId);
      if (!alert) return reply.status(404).send({ error: 'Alert not found' });

      const ward = db.findWardById(alert.wardId);
      if (!ward || !isGuardianOfWard(request.auth!, ward)) {
        return reply.status(403).send({ error: 'Only the guardian can update alert status' });
      }

      const nextStatus = request.body?.status === 'acknowledged' ? 'acknowledged' : 'resolved';
      const updated = db.updateAlertStatus(alert.id, nextStatus);
      if (updated) {
        wsHub.broadcastToGuardian(ward.guardianId, { type: 'ALERT_UPDATED', alert: updated });
      }
      return reply.send({ alert: updated });
    }
  );
}
