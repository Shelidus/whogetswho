import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getVerifiedTestDatabaseUrl } from '../integration/helpers/test-db';

describe('integration test DB safety guards (test-db.ts)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.TEST_DATABASE_URL;
    delete process.env.DATABASE_URL;
    delete process.env.ALLOW_DISPOSABLE_TEST_DB;
    Reflect.set(process.env, 'NODE_ENV', 'test');
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('requires TEST_DATABASE_URL explicitly and never falls back to DATABASE_URL', () => {
    process.env.DATABASE_URL = 'postgresql://postgres:postgres@localhost:5432/secret_santa';
    expect(() => getVerifiedTestDatabaseUrl()).toThrow(/TEST_DATABASE_URL is required/);
  });

  it('rejects malformed URLs and non-PostgreSQL protocols', () => {
    process.env.TEST_DATABASE_URL = 'not-a-url';
    expect(() => getVerifiedTestDatabaseUrl()).toThrow(/not a valid URL/);

    process.env.TEST_DATABASE_URL = 'mysql://localhost:3306/secret_santa_test';
    expect(() => getVerifiedTestDatabaseUrl()).toThrow(/postgresql:\/\//);
  });

  it('refuses to run when NODE_ENV=production even on localhost with opt-in', () => {
    Reflect.set(process.env, 'NODE_ENV', 'production');
    process.env.TEST_DATABASE_URL =
      'postgresql://postgres:postgres@localhost:5432/secret_santa_test';
    process.env.ALLOW_DISPOSABLE_TEST_DB = '1';
    expect(() => getVerifiedTestDatabaseUrl()).toThrow(/NODE_ENV=production/);
  });

  it('never allows TEST_DATABASE_URL to equal DATABASE_URL, even with ALLOW_DISPOSABLE_TEST_DB=1', () => {
    const sharedUrl = 'postgresql://postgres:postgres@localhost:5432/secret_santa_test';
    process.env.DATABASE_URL = sharedUrl;
    process.env.TEST_DATABASE_URL = sharedUrl;
    process.env.ALLOW_DISPOSABLE_TEST_DB = '1';
    expect(() => getVerifiedTestDatabaseUrl()).toThrow(/must never equal DATABASE_URL/);
  });

  it('rejects remote databases with "test" in the name unless ALLOW_DISPOSABLE_TEST_DB=1 is set', () => {
    process.env.TEST_DATABASE_URL =
      'postgresql://user:pass@ep-cool-branch.us-east-2.aws.neon.tech/secret_santa_test';
    expect(() => getVerifiedTestDatabaseUrl()).toThrow(/ALLOW_DISPOSABLE_TEST_DB=1/);
  });

  it('rejects remote databases with ALLOW_DISPOSABLE_TEST_DB=1 if the database name is not an isolated test name', () => {
    process.env.ALLOW_DISPOSABLE_TEST_DB = '1';
    process.env.TEST_DATABASE_URL =
      'postgresql://user:pass@ep-cool-branch.us-east-2.aws.neon.tech/neondb';
    expect(() => getVerifiedTestDatabaseUrl()).toThrow(/isolated test database name/);

    process.env.TEST_DATABASE_URL =
      'postgresql://user:pass@ep-cool-branch.us-east-2.aws.neon.tech/mytestapp';
    expect(() => getVerifiedTestDatabaseUrl()).toThrow(/isolated test database name/);
  });

  it('allows remote databases only when ALLOW_DISPOSABLE_TEST_DB=1, isolated test DB name, and distinct from DATABASE_URL', () => {
    process.env.ALLOW_DISPOSABLE_TEST_DB = '1';
    process.env.DATABASE_URL =
      'postgresql://user:pass@ep-prod.us-east-2.aws.neon.tech/secret_santa';
    process.env.TEST_DATABASE_URL =
      'postgresql://user:pass@ep-test-branch.us-east-2.aws.neon.tech/secret_santa_test';
    expect(getVerifiedTestDatabaseUrl()).toBe(process.env.TEST_DATABASE_URL);
  });

  it('allows disposable localhost/loopback databases distinct from DATABASE_URL', () => {
    process.env.DATABASE_URL = 'postgresql://postgres:postgres@localhost:5432/secret_santa';
    process.env.TEST_DATABASE_URL =
      'postgresql://postgres:postgres@127.0.0.1:5432/secret_santa_test';
    expect(getVerifiedTestDatabaseUrl()).toBe(process.env.TEST_DATABASE_URL);
  });

  it('resetTestDatabase truncates only the 12 test-owned app tables and not drizzle migration tables', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'tests/integration/helpers/test-db.ts'),
      'utf8',
    );
    const truncateMatch = src.match(/TRUNCATE TABLE([\s\S]*?)RESTART IDENTITY CASCADE/i);
    expect(truncateMatch?.[1]).toBeDefined();
    const tables = truncateMatch![1]!
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    expect(tables).toEqual([
      'gift_reservations',
      'wishlist_items',
      'wishlists',
      'assignments',
      'exclusions',
      'invite_deliveries',
      'participants',
      'groups',
      'otp_challenges',
      'sessions',
      'users',
      'rate_limits',
    ]);
    expect(tables).not.toContain('__drizzle_migrations');
  });
});
