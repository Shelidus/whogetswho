import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createInviteToken } from '@/lib/auth/tokens';
import { createDrizzleSessionStore } from '@/lib/auth/session';
import { assignments, exclusions, groups, participants } from '@/lib/db/schema';
import { createDrizzleExclusionStore } from '@/lib/exclusions/drizzle-store';
import { createDrizzleGroupCompletionStore } from '@/lib/groups/completion-drizzle-store';
import { createDrizzleGroupDrawStore } from '@/lib/groups/draw-drizzle-store';
import { createDrizzleParticipantStore } from '@/lib/participants/drizzle-store';
import { applyAllMigrations, closeTestDb, getTestDb, resetTestDatabase } from './helpers/test-db';

const SECRET = 'i'.repeat(64);

describe('PostgreSQL integration — B. Exclusions & C. Draw and redraw', () => {
  beforeAll(async () => {
    await applyAllMigrations();
  });

  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  async function seedFourMemberGroup() {
    const db = getTestDb();
    const sessionStore = createDrizzleSessionStore(db);
    const completionStore = createDrizzleGroupCompletionStore(db);
    const organiser = await sessionStore.upsertUserByEmail('org@example.com');
    const ids = [
      '20000000-0000-4000-8000-000000000001',
      '20000000-0000-4000-8000-000000000002',
      '20000000-0000-4000-8000-000000000003',
      '20000000-0000-4000-8000-000000000004',
    ] as const;

    const completed = await completionStore.completeGroup(organiser.id, {
      type: 'draw',
      title: 'Family Draw',
      occasion: 'Christmas',
      eventDate: '2026-12-25',
      budgetMinor: 100000,
      currency: 'INR',
      message: 'Ho ho ho',
      excludeMode: 'none',
      participants: [
        {
          clientId: 'c1',
          id: ids[0],
          userId: organiser.id,
          name: 'Alice',
          email: organiser.email,
          participatesInDraw: true,
          isOrganiser: true,
          inviteTokenHash: createInviteToken(SECRET).tokenHash,
        },
        {
          clientId: 'c2',
          id: ids[1],
          userId: null,
          name: 'Bob',
          email: null,
          participatesInDraw: true,
          isOrganiser: false,
          inviteTokenHash: createInviteToken(SECRET).tokenHash,
        },
        {
          clientId: 'c3',
          id: ids[2],
          userId: null,
          name: 'Carol',
          email: null,
          participatesInDraw: true,
          isOrganiser: false,
          inviteTokenHash: createInviteToken(SECRET).tokenHash,
        },
        {
          clientId: 'c4',
          id: ids[3],
          userId: null,
          name: 'Dave',
          email: null,
          participatesInDraw: true,
          isOrganiser: false,
          inviteTokenHash: createInviteToken(SECRET).tokenHash,
        },
      ],
      exclusions: [],
    });

    return { db, organiser, group: completed.group, ids };
  }

  it('replaces mutual/one-way exclusions, reconstructs canonical rules, preserves previous_draw, and cleans up opt-outs', async () => {
    const { db, organiser, group, ids } = await seedFourMemberGroup();
    const exclusionStore = createDrizzleExclusionStore(db);
    const participantStore = createDrizzleParticipantStore(db);

    // Seed a previous_draw row to verify replacement preserves historical rows
    await db.insert(exclusions).values({
      groupId: group.id,
      giverId: ids[2],
      excludedReceiverId: ids[3],
      source: 'previous_draw',
    });

    const replaced = await exclusionStore.replaceExclusions(group.id, organiser.id, {
      excludeMode: 'manual',
      rules: [
        { giverId: ids[0], excludedId: ids[1], direction: 'mutual' },
        { giverId: ids[1], excludedId: ids[2], direction: 'one_way' },
      ],
    });
    expect(replaced.status).toBe('updated');

    const fetched = await exclusionStore.getExclusions(group.id, organiser.id);
    expect(fetched.status).toBe('found');
    if (fetched.status === 'found') {
      expect(fetched.excludeMode).toBe('manual');
      expect(fetched.rules).toEqual([
        { giverId: ids[0], excludedId: ids[1], direction: 'mutual' },
        { giverId: ids[1], excludedId: ids[2], direction: 'one_way' },
      ]);
    }

    // previous_draw row is still preserved in PostgreSQL
    const allExclusionRows = await db
      .select()
      .from(exclusions)
      .where(eq(exclusions.groupId, group.id));
    expect(allExclusionRows.some((r) => r.source === 'previous_draw')).toBe(true);

    // Opting out participant 1 cleans up all exclusion rows referencing them
    const optOut = await participantStore.updateParticipant(group.id, organiser.id, ids[1], {
      participatesInDraw: false,
    });
    expect(optOut.status).toBe('updated');

    const afterOptOut = await exclusionStore.getExclusions(group.id, organiser.id);
    expect(afterOptOut.status).toBe('found');
    if (afterOptOut.status === 'found') {
      expect(afterOptOut.rules).toEqual([]);
    }
  });

  it('enforces cross-group foreign key rejection and rejects infeasible draws without partial writes', async () => {
    const { db, organiser, group, ids } = await seedFourMemberGroup();
    const exclusionStore = createDrizzleExclusionStore(db);
    const drawStore = createDrizzleGroupDrawStore(db);

    // Infeasible exclusion combination: Alice cannot draw anyone
    const infeasible = await exclusionStore.replaceExclusions(group.id, organiser.id, {
      excludeMode: 'manual',
      rules: [
        { giverId: ids[0], excludedId: ids[1], direction: 'one_way' },
        { giverId: ids[0], excludedId: ids[2], direction: 'one_way' },
        { giverId: ids[0], excludedId: ids[3], direction: 'one_way' },
      ],
    });
    expect(infeasible.status).toBe('infeasible');

    // Cross-group FK check: inserting an exclusion referencing a non-existent participant fails at PostgreSQL level
    await expect(
      db.insert(exclusions).values({
        groupId: group.id,
        giverId: ids[0],
        excludedReceiverId: '99999999-9999-4999-8999-999999999999',
        source: 'manual',
      }),
    ).rejects.toThrow();

    // Opting out two participants leaves 2 active drawers -> draw infeasible -> 0 assignment rows written
    const participantStore = createDrizzleParticipantStore(db);
    await participantStore.updateParticipant(group.id, organiser.id, ids[2], {
      participatesInDraw: false,
    });
    await participantStore.updateParticipant(group.id, organiser.id, ids[3], {
      participatesInDraw: false,
    });
    const infeasibleDraw = await drawStore.drawGroup(group.id, organiser.id);
    expect(infeasibleDraw.status).toBe('infeasible');

    const assignmentRows = await db
      .select()
      .from(assignments)
      .where(eq(assignments.groupId, group.id));
    expect(assignmentRows).toHaveLength(0);
  });

  it('draws, increments drawRound on redraw, resets revealedAt, and preserves inviteStatus', async () => {
    const { db, organiser, group, ids } = await seedFourMemberGroup();
    const exclusionStore = createDrizzleExclusionStore(db);
    const drawStore = createDrizzleGroupDrawStore(db);

    await exclusionStore.replaceExclusions(group.id, organiser.id, {
      excludeMode: 'manual',
      rules: [{ giverId: ids[0], excludedId: ids[1], direction: 'mutual' }],
    });

    const drawn = await drawStore.drawGroup(group.id, organiser.id);
    expect(drawn.status).toBe('drawn');
    if (drawn.status === 'drawn') {
      expect(drawn.count).toBe(4);
    }

    // Simulate participants having joined and revealed their round-1 draw
    await db
      .update(participants)
      .set({ inviteStatus: 'opened_reveal', revealedAt: new Date() })
      .where(eq(participants.groupId, group.id));

    const redrawn = await drawStore.redrawGroup(group.id, organiser.id);
    expect(redrawn.status).toBe('drawn');
    if (redrawn.status === 'drawn') {
      expect(redrawn.drawRound).toBe(2);
    }

    const round2Rows = await db.select().from(assignments).where(eq(assignments.groupId, group.id));
    expect(round2Rows).toHaveLength(4);
    expect(round2Rows.every((r) => r.drawRound === 2)).toBe(true);

    const groupRow = await db.select().from(groups).where(eq(groups.id, group.id)).limit(1);
    expect(groupRow[0]?.drawRound).toBe(2);

    const participantRows = await db
      .select()
      .from(participants)
      .where(eq(participants.groupId, group.id));
    expect(participantRows.every((p) => p.revealedAt === null)).toBe(true);
    expect(participantRows.every((p) => p.inviteStatus === 'opened_reveal')).toBe(true);
  });
});
