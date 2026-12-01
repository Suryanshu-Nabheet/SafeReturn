import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import { AppDatabase } from './db.js';
import { verifyToken } from './auth.js';
import { GuardianWsHub } from './ws.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerWardRoutes } from './routes/wards.js';
import { registerTelemetryRoutes } from './routes/telemetry.js';
import { registerSafeZoneRoutes } from './routes/safeZones.js';
import { registerAlertRoutes } from './routes/alerts.js';
import { registerShareRoutes } from './routes/share.js';

export interface BuildAppOptions {
  dbPath?: string;
  jwtSecret?: string;
  logger?: boolean;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<{
  app: FastifyInstance;
  db: AppDatabase;
  wsHub: GuardianWsHub;
}> {
  const envSecret = process.env.SAFERETURN_JWT_SECRET;
  if (!options.jwtSecret && process.env.NODE_ENV === 'production' && !envSecret) {
    throw new Error('SAFERETURN_JWT_SECRET must be set in production');
  }
  const secret =
    options.jwtSecret ?? envSecret ?? 'safereturn-dev-secret-change-in-production';
  const db = new AppDatabase(options.dbPath ?? process.env.SAFERETURN_DB_PATH ?? 'safereturn.db');
  const wsHub = new GuardianWsHub();

  const app = Fastify({ logger: options.logger ?? false });

  await app.register(cors, { origin: true });
  await app.register(websocket);

  app.get('/health', async () => ({
    ok: true,
    service: 'safereturn-api',
    timestamp: new Date().toISOString(),
  }));

  // Real-time WebSocket stream for Guardians (?token=...)
  app.get('/ws', { websocket: true }, (socket, request) => {
    const url = new URL(request.url, 'http://localhost');
    const token = url.searchParams.get('token');
    if (!token) {
      socket.close(4001, 'Missing token');
      return;
    }
    const payload = verifyToken(token, secret);
    if (!payload || payload.kind !== 'user') {
      socket.close(4003, 'Unauthorized');
      return;
    }
    wsHub.register(payload.sub, socket);
  });

  registerAuthRoutes(app, db, secret);
  registerWardRoutes(app, db, wsHub, secret);
  registerTelemetryRoutes(app, db, wsHub, secret);
  registerSafeZoneRoutes(app, db, secret);
  registerAlertRoutes(app, db, wsHub, secret);
  registerShareRoutes(app, db, secret);

  app.addHook('onClose', async () => {
    db.close();
  });

  return { app, db, wsHub };
}
