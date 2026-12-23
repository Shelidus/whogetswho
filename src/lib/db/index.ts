import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

const globalForDb = globalThis as unknown as { pgPool?: Pool };

function getPool(): Pool {
  if (!globalForDb.pgPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is not set');
    }
    globalForDb.pgPool = new Pool({
      connectionString,
      max: process.env.NODE_ENV === 'production' ? 5 : 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
  }
  return globalForDb.pgPool;
}

export function getDb() {
  return drizzle(getPool(), { schema });
}

export async function pingDb(): Promise<boolean> {
  const pool = getPool();
  await pool.query('SELECT 1');
  return true;
}

export async function closeDbPool(): Promise<void> {
  if (globalForDb.pgPool) {
    const pool = globalForDb.pgPool;
    globalForDb.pgPool = undefined;
    await pool.end();
  }
}
