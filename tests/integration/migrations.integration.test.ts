import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyAllMigrations, closeTestDb, getTestPool } from './helpers/test-db';

describe('PostgreSQL migrations 0000–0004 verification', () => {
  beforeAll(async () => {
    await applyAllMigrations();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it('re-runs Drizzle migrate() idempotently without duplicating objects or failing', async () => {
    await expect(applyAllMigrations()).resolves.toBeDefined();
  });

  it('creates all 12 application tables and Drizzle migration history', async () => {
    const pool = getTestPool();
    const res = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name;`,
    );
    const names = res.rows.map((r) => r.table_name);
    expect(names).toEqual(
      expect.arrayContaining([
        'assignments',
        'exclusions',
        'gift_reservations',
        'groups',
        'invite_deliveries',
        'otp_challenges',
        'participants',
        'rate_limits',
        'sessions',
        'users',
        'wishlist_items',
        'wishlists',
      ]),
    );
  });

  it('enforces groups.draw_round, invite_deliveries, composite FKs, unique token hashes, and check constraints', async () => {
    const pool = getTestPool();

    const drawRoundCol = await pool.query<{
      data_type: string;
      is_nullable: string;
      column_default: string | null;
    }>(
      `SELECT data_type, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'groups' AND column_name = 'draw_round';`,
    );
    expect(drawRoundCol.rows[0]).toEqual({
      data_type: 'integer',
      is_nullable: 'NO',
      column_default: '1',
    });

    const constraints = await pool.query<{ conname: string; contype: string }>(
      `SELECT conname, contype FROM pg_constraint
       WHERE connamespace = 'public'::regnamespace
       ORDER BY conname;`,
    );
    const conNames = constraints.rows.map((r) => r.conname);
    expect(conNames).toEqual(
      expect.arrayContaining([
        'groups_draw_round_positive',
        'assignments_no_self',
        'exclusions_no_self',
        'assignments_giver_same_group_fk',
        'assignments_receiver_same_group_fk',
        'exclusions_giver_same_group_fk',
        'exclusions_receiver_same_group_fk',
        'invite_deliveries_participant_same_group_fk',
        'participants_invite_token_hash_unique',
        'sessions_token_hash_unique',
        'groups_open_join_token_hash_unique',
      ]),
    );

    const indexes = await pool.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public';`,
    );
    const idxNames = indexes.rows.map((r) => r.indexname);
    expect(idxNames).toEqual(
      expect.arrayContaining([
        'assignments_unique_giver',
        'assignments_unique_receiver',
        'exclusions_unique_pair',
        'participants_group_id_id_unique',
        'invite_deliveries_group_participant_created_idx',
      ]),
    );
  });
});
