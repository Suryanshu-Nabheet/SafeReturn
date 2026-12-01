import type { FastifyInstance } from 'fastify';
import { createSafeZoneSchema } from '@safereturn/shared';
import type { AppDatabase } from '../db.js';
import { createAuthGuard } from '../auth.js';
import { canAccessWard, isGuardianOfWard } from '../helpers.js';

export function registerSafeZoneRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  secret: string
): void {
  const authenticate = createAuthGuard(secret);

  app.get<{ Params: { wardId: string } }>(
    '/api/safe-zones/:wardId',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const ward = db.findWardById(request.params.wardId);
      if (!ward) return reply.status(404).send({ error: 'Ward not found' });
      if (!canAccessWard(request.auth!, ward)) {
        return reply.status(403).send({ error: 'Forbidden' });
      }
      return reply.send({ safeZones: db.getSafeZonesForWard(ward.id) });
    }
  );

  app.post('/api/safe-zones', { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = createSafeZoneSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid safe zone', details: parsed.error.flatten() });
    }

    const ward = db.findWardById(parsed.data.wardId);
    if (!ward) return reply.status(404).send({ error: 'Ward not found' });
    if (!isGuardianOfWard(request.auth!, ward)) {
      return reply.status(403).send({ error: 'Only the guardian can manage safe zones' });
    }

    const safeZone = db.createSafeZone(parsed.data);
    return reply.status(201).send({ safeZone });
  });

  app.delete<{ Params: { zoneId: string } }>(
    '/api/safe-zones/:zoneId',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const zone = db.findSafeZoneById(request.params.zoneId);
      if (!zone) return reply.status(404).send({ error: 'Safe zone not found' });
      const ward = db.findWardById(zone.wardId);
      if (!ward || !isGuardianOfWard(request.auth!, ward)) {
        return reply.status(403).send({ error: 'Forbidden' });
      }

      db.deleteSafeZone(zone.id);
      return reply.send({ deleted: true });
    }
  );
}
