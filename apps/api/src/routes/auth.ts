import type { FastifyInstance } from 'fastify';
import { loginSchema, registerSchema } from '@safereturn/shared';
import type { AppDatabase } from '../db.js';
import { createAuthGuard, hashPassword, signToken, verifyPassword } from '../auth.js';

export function registerAuthRoutes(app: FastifyInstance, db: AppDatabase, secret: string): void {
  const authenticate = createAuthGuard(secret);

  app.post('/api/auth/register', async (request, reply) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid input', details: parsed.error.flatten() });
    }

    const existing = db.findUserByEmail(parsed.data.email);
    if (existing) {
      return reply.status(409).send({ error: 'An account with this email already exists' });
    }

    const user = db.createUser({
      name: parsed.data.name,
      email: parsed.data.email,
      phone: parsed.data.phone,
      role: parsed.data.role,
      passwordHash: hashPassword(parsed.data.password),
    });

    const token = signToken(
      { kind: 'user', sub: user.id, role: user.role },
      secret
    );

    const { passwordHash: _ignored, ...safeUser } = user;
    return reply.status(201).send({ user: safeUser, token });
  });

  app.post('/api/auth/login', async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid input', details: parsed.error.flatten() });
    }

    const user = db.findUserByEmail(parsed.data.email);
    if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
      return reply.status(401).send({ error: 'Invalid email or password' });
    }

    const token = signToken(
      { kind: 'user', sub: user.id, role: user.role },
      secret
    );

    const { passwordHash: _ignored, ...safeUser } = user;
    return reply.send({ user: safeUser, token });
  });

  app.get('/api/auth/me', { preHandler: [authenticate] }, async (request, reply) => {
    const auth = request.auth!;
    if (auth.kind === 'user') {
      const user = db.findUserById(auth.sub);
      if (!user) return reply.status(404).send({ error: 'User not found' });
      const { passwordHash: _ignored, ...safeUser } = user;
      return reply.send({ kind: 'user', user: safeUser });
    }

    const ward = db.findWardById(auth.sub);
    if (!ward) return reply.status(404).send({ error: 'Ward device not found' });
    const guardian = db.findUserById(ward.guardianId);
    return reply.send({
      kind: 'ward_device',
      ward,
      guardian: guardian
        ? { id: guardian.id, name: guardian.name, phone: guardian.phone }
        : null,
    });
  });
}
