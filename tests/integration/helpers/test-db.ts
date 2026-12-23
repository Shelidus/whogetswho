import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import * as schema from '@/lib/db/schema';

const MIGRATIONS_FOLDER = path.resolve(process.cwd(), 'drizzle');
const ISOLATED_TEST_DB_NAME_PATTERN = /(?:^|[_-])test(?:$|[_-])/i;

let sharedPool: Pool | null = null;

function urlsMatch(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return false;
  }
}

/**
 * Validates that `TEST_DATABASE_URL` points to an explicitly disposable
 * local or isolated test PostgreSQL instance so integration tests and
 * migrations can never target a production database.
 */
export function getVerifiedTestDatabaseUrl(): string {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run destructive integration tests when NODE_ENV=production.');
  }

  const testUrl = process.env.TEST_DATABASE_URL?.trim();
  if (!testUrl) {
    throw new Error(
      'TEST_DATABASE_URL is required for PostgreSQL integration tests. Configure a disposable local or isolated test branch URL.',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(testUrl);
  } catch {
    throw new Error('TEST_DATABASE_URL is not a valid URL.');
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error('TEST_DATABASE_URL must use the postgresql:// protocol.');
  }

  const prodUrl = process.env.DATABASE_URL?.trim();
  if (prodUrl && urlsMatch(prodUrl, testUrl)) {
    throw new Error(
      'Refusing to run integration tests: TEST_DATABASE_URL must never equal DATABASE_URL.',
    );
  }

  const host = parsed.hostname.toLowerCase();
  const dbName = parsed.pathname.replace(/^\//, '');
  const isLocalHost =
    host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';

  if (!isLocalHost) {
    const hasExplicitOptIn = process.env.ALLOW_DISPOSABLE_TEST_DB === '1';
    const hasIsolatedTestName = ISOLATED_TEST_DB_NAME_PATTERN.test(dbName);
    if (!hasExplicitOptIn || !hasIsolatedTestName) {
      throw new Error(
        'Remote TEST_DATABASE_URL requires both ALLOW_DISPOSABLE_TEST_DB=1 and an isolated test database name (e.g. secret_santa_test or *_test).',
      );
    }
  }

  return testUrl;
}

export function getTestPool(): Pool {
  if (!sharedPool) {
    sharedPool = new Pool({
      connectionString: getVerifiedTestDatabaseUrl(),
      max: 10,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
    });
  }
  return sharedPool;
}

export function getTestDb() {
  return drizzle(getTestPool(), { schema });
}

export async function applyAllMigrations() {
  const db = getTestDb();
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  return db;
}

export async function resetTestDatabase(): Promise<void> {
  const pool = getTestPool();
  await pool.query(`
    TRUNCATE TABLE
      gift_reservations,
      wishlist_items,
      wishlists,
      assignments,
      exclusions,
      invite_deliveries,
      participants,
      groups,
      otp_challenges,
      sessions,
      users,
      rate_limits
    RESTART IDENTITY CASCADE;
  `);
}

export async function closeTestDb(): Promise<void> {
  if (sharedPool) {
    const pool = sharedPool;
    sharedPool = null;
    await pool.end();
  }
}
