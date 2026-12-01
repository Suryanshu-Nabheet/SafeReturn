import * as SQLite from 'expo-sqlite';
import type { LocationPoint } from '@safereturn/shared';

type QueuedRow = {
  id: number;
  payload: string;
  created_at: string;
};

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync('safereturn_offline.db');
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS location_queue (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          payload TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
      return db;
    })();
  }
  return dbPromise;
}

export type QueuedLocationInput = Omit<LocationPoint, 'id' | 'receivedAt'>;

export async function enqueueLocationPoint(point: QueuedLocationInput): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    'INSERT INTO location_queue (payload, created_at) VALUES (?, ?)',
    JSON.stringify(point),
    new Date().toISOString()
  );
}

export async function peekQueuedPoints(limit: number = 50): Promise<{
  ids: number[];
  points: QueuedLocationInput[];
}> {
  const db = await getDb();
  const rows = await db.getAllAsync<QueuedRow>(
    'SELECT id, payload, created_at FROM location_queue ORDER BY id ASC LIMIT ?',
    limit
  );
  const ids: number[] = [];
  const points: QueuedLocationInput[] = [];
  for (const row of rows) {
    try {
      points.push(JSON.parse(row.payload) as QueuedLocationInput);
      ids.push(row.id);
    } catch {
      ids.push(row.id);
    }
  }
  return { ids, points };
}

export async function removeQueuedPoints(ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();
  const placeholders = ids.map(() => '?').join(',');
  await db.runAsync(`DELETE FROM location_queue WHERE id IN (${placeholders})`, ...ids);
}

export async function getQueuedCount(): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ cnt: number }>(
    'SELECT COUNT(*) as cnt FROM location_queue'
  );
  return row?.cnt ?? 0;
}
