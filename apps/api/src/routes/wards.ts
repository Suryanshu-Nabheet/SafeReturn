import type { FastifyInstance } from 'fastify';
import {
  createWardSchema,
  isInsideSafeZone,
  pairDeviceSchema,
  updateWardSchema,
  type WardLiveStatus,
} from '@safereturn/shared';
import type { AppDatabase } from '../db.js';
import { createAuthGuard, signToken } from '../auth.js';
import { canAccessWard, generatePairingCode, isGuardianOfWard } from '../helpers.js';
import type { GuardianWsHub } from '../ws.js';

export function registerWardRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  wsHub: GuardianWsHub,
  secret: string
): void {
  const authenticate = createAuthGuard(secret);

  // List wards for authenticated guardian (or the single ward for a ward_device token)
  app.get('/api/wards', { preHandler: [authenticate] }, async (request) => {
    const auth = request.auth!;
    const wards =
      auth.kind === 'user'
        ? db.findWardsByGuardianId(auth.sub)
        : (() => {
            const w = db.findWardById(auth.sub);
            return w ? [w] : [];
          })();

    const statuses: WardLiveStatus[] = wards.map((ward) => {
      const latestLocation = db.getLatestLocation(ward.id);
      const latestContext = db.getLatestDeviceContext(ward.id);
      const safeZones = db.getSafeZonesForWard(ward.id);
      const alerts = db.getAlertsForWard(ward.id, 30).filter((a) => a.status !== 'resolved');
      const currentSafeZoneNames = latestLocation
        ? safeZones
            .filter((z) => isInsideSafeZone(latestLocation.latitude, latestLocation.longitude, z))
            .map((z) => z.name)
        : [];

      return {
        ward,
        latestLocation,
        latestContext,
        activeAlertsCount: alerts.length,
        safeZones,
        isInsideAnySafeZone: currentSafeZoneNames.length > 0,
        currentSafeZoneNames,
      };
    });

    return { wards: statuses };
  });

  // Create a ward profile + generate initial 6-digit pairing code
  app.post('/api/wards', { preHandler: [authenticate] }, async (request, reply) => {
    const auth = request.auth!;
    if (auth.kind !== 'user') {
      return reply.status(403).send({ error: 'Only guardian accounts can create ward profiles' });
    }

    const parsed = createWardSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid input', details: parsed.error.flatten() });
    }

    const pairingCode = generatePairingCode();
    const pairingExpiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

    const ward = db.createWard({
      guardianId: auth.sub,
      ...parsed.data,
      pairingCode,
      pairingExpiresAt,
    });

    // Auto-create a default "Home" Safe Zone if home coordinates are provided
    if (ward.homeLatitude !== null && ward.homeLongitude !== null) {
      db.createSafeZone({
        wardId: ward.id,
        name: 'Home',
        latitude: ward.homeLatitude,
        longitude: ward.homeLongitude,
        radiusMeters: 150,
        notifyOnExit: true,
        notifyOnEnter: false,
      });
    }

    return reply.status(201).send({ ward });
  });

  // Update ward profile (medical notes, manual IMEI, home address, etc.)
  app.patch<{ Params: { wardId: string } }>(
    '/api/wards/:wardId',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const ward = db.findWardById(request.params.wardId);
      if (!ward) return reply.status(404).send({ error: 'Ward not found' });
      if (!isGuardianOfWard(request.auth!, ward)) {
        return reply.status(403).send({ error: 'Forbidden' });
      }

      const parsed = updateWardSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: 'Invalid input', details: parsed.error.flatten() });
      }

      const updated = db.updateWardProfile(ward.id, parsed.data);
      return reply.send({ ward: updated });
    }
  );

  // Rotate / regenerate 6-digit pairing code
  app.post<{ Params: { wardId: string } }>(
    '/api/wards/:wardId/pairing-code',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const ward = db.findWardById(request.params.wardId);
      if (!ward) return reply.status(404).send({ error: 'Ward not found' });
      if (!isGuardianOfWard(request.auth!, ward)) {
        return reply.status(403).send({ error: 'Forbidden' });
      }

      const pairingCode = generatePairingCode();
      const pairingExpiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      const updated = db.updateWardPairingCode(ward.id, pairingCode, pairingExpiresAt);
      return reply.send({ ward: updated });
    }
  );

  // Pair a Ward's phone using the 6-digit code (no prior login needed on the Ward phone)
  app.post('/api/wards/pair', async (request, reply) => {
    const parsed = pairDeviceSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid pairing request', details: parsed.error.flatten() });
    }

    const ward = db.findWardByPairingCode(parsed.data.pairingCode);
    if (!ward) {
      return reply.status(404).send({ error: 'Invalid pairing code' });
    }

    if (ward.pairingExpiresAt && new Date(ward.pairingExpiresAt).getTime() < Date.now()) {
      return reply.status(410).send({ error: 'Pairing code has expired. Ask your guardian for a new code.' });
    }

    const paired = db.completeWardPairing(
      ward.id,
      parsed.data.deviceId,
      parsed.data.deviceModel ?? null
    );
    if (!paired) {
      return reply.status(500).send({ error: 'Failed to complete pairing' });
    }

    const guardian = db.findUserById(paired.guardianId);
    const deviceToken = signToken(
      {
        kind: 'ward_device',
        sub: paired.id,
        role: 'ward',
        guardianId: paired.guardianId,
        deviceId: parsed.data.deviceId,
      },
      secret,
      60 * 60 * 24 * 365 // 1 year device token
    );

    wsHub.broadcastToGuardian(paired.guardianId, {
      type: 'WARD_PAIRED',
      ward: paired,
    });

    return reply.send({
      token: deviceToken,
      ward: paired,
      guardian: guardian
        ? { id: guardian.id, name: guardian.name, phone: guardian.phone }
        : null,
    });
  });

  // Get detailed ward status + recent location history
  app.get<{ Params: { wardId: string }; Querystring: { limit?: string } }>(
    '/api/wards/:wardId/history',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const ward = db.findWardById(request.params.wardId);
      if (!ward) return reply.status(404).send({ error: 'Ward not found' });
      if (!canAccessWard(request.auth!, ward)) {
        return reply.status(403).send({ error: 'Forbidden' });
      }

      const limit = Math.min(Math.max(Number(request.query.limit ?? 100), 1), 500);
      const locations = db.getLocationHistory(ward.id, limit);
      return reply.send({ ward, locations });
    }
  );
}
