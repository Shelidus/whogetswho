import fs from 'node:fs';
import path from 'node:path';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import * as schema from '@/lib/db/schema';

const DRIZZLE_DIR = path.resolve(process.cwd(), 'drizzle');

interface JournalEntry {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
}

describe('drizzle migrations 0000–0004 & schema consistency', () => {
  it('registers migrations 0000–0004 in sequential order with SQL and snapshot files', () => {
    const journalPath = path.join(DRIZZLE_DIR, 'meta', '_journal.json');
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      dialect: string;
      entries: JournalEntry[];
    };

    expect(journal.dialect).toBe('postgresql');
    expect(journal.entries.map((entry) => entry.tag)).toEqual([
      '0000_smart_mole_man',
      '0001_steady_whiplash',
      '0002_productive_karen_page',
      '0003_add_group_draw_round',
      '0004_add_invite_deliveries',
    ]);

    journal.entries.forEach((entry, index) => {
      expect(entry.idx).toBe(index);
      const sqlFile = path.join(DRIZZLE_DIR, `${entry.tag}.sql`);
      const snapshotFile = path.join(
        DRIZZLE_DIR,
        'meta',
        `${String(index).padStart(4, '0')}_snapshot.json`,
      );
      expect(fs.existsSync(sqlFile)).toBe(true);
      expect(fs.existsSync(snapshotFile)).toBe(true);
      expect(fs.readFileSync(sqlFile, 'utf8').trim().length).toBeGreaterThan(0);
    });
  });

  it('matches all 12 Drizzle schema tables and key constraints across 0000–0004 SQL', () => {
    const sqlFiles = [
      '0000_smart_mole_man.sql',
      '0001_steady_whiplash.sql',
      '0002_productive_karen_page.sql',
      '0003_add_group_draw_round.sql',
      '0004_add_invite_deliveries.sql',
    ];
    const combinedSql = sqlFiles
      .map((file) => fs.readFileSync(path.join(DRIZZLE_DIR, file), 'utf8'))
      .join('\n');

    const tables = [
      schema.users,
      schema.sessions,
      schema.otpChallenges,
      schema.groups,
      schema.participants,
      schema.inviteDeliveries,
      schema.exclusions,
      schema.assignments,
      schema.wishlists,
      schema.wishlistItems,
      schema.giftReservations,
      schema.rateLimits,
    ];
    expect(tables).toHaveLength(12);

    for (const table of tables) {
      const cfg = getTableConfig(table);
      expect(combinedSql).toContain(`CREATE TABLE "${cfg.name}"`);
    }

    // Key uniqueness, check, and composite FK invariants across migrations
    expect(combinedSql).toContain(
      'CONSTRAINT "participants_invite_token_hash_unique" UNIQUE("invite_token_hash")',
    );
    expect(combinedSql).toContain('CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")');
    expect(combinedSql).toContain(
      'CONSTRAINT "groups_open_join_token_hash_unique" UNIQUE("open_join_token_hash")',
    );
    expect(combinedSql).toContain('ADD COLUMN "draw_round" integer DEFAULT 1 NOT NULL');
    expect(combinedSql).toContain(
      'CONSTRAINT "groups_draw_round_positive" CHECK ("groups"."draw_round" >= 1)',
    );
    expect(combinedSql).toContain('CREATE TABLE "invite_deliveries"');
    expect(combinedSql).toContain('CONSTRAINT "invite_deliveries_participant_same_group_fk"');
    expect(combinedSql).toContain('CONSTRAINT "assignments_giver_same_group_fk"');
    expect(combinedSql).toContain('CONSTRAINT "assignments_receiver_same_group_fk"');
    expect(combinedSql).toContain('CONSTRAINT "exclusions_giver_same_group_fk"');
    expect(combinedSql).toContain('CONSTRAINT "exclusions_receiver_same_group_fk"');
    expect(combinedSql).not.toContain('DROP TABLE');
  });
});
