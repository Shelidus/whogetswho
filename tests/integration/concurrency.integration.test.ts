import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDrizzleSessionStore } from '@/lib/auth/session';
import { createInviteToken } from '@/lib/auth/tokens';
import { assignments, groups, participants } from '@/lib/db/schema';
import { createDrizzleGroupCompletionStore } from '@/lib/groups/completion-drizzle-store';
import { createDrizzleGroupDrawStore } from '@/lib/groups/draw-drizzle-store';
import { createDrizzleInvitationStore } from '@/lib/invitations/drizzle-store';
import { createDrizzleParticipantStore } from '@/lib/participants/drizzle-store';
import { applyAllMigrations, closeTestDb, getTestDb, resetTestDatabase } from './helpers/test-db';

const SECRET = 'i'.repeat(64);

describe('PostgreSQL transactions & concurrency verification', () => {
  beforeAll(async () => {
    await applyAllMigrations();
  });

  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  async function seedGroup(memberCount = 4) {
    const db = getTestDb();
    const sessionStore = createDrizzleSessionStore(db);
    const completionStore = createDrizzleGroupCompletionStore(db);
    const organiser = await sessionStore.upsertUserByEmail('concurrent@example.com');

    const ids = Array.from(
      { length: memberCount },
      (_, idx) => `30000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`,
    );
    const tokens = ids.map(() => createInviteToken(SECRET));

    const completed = await completionStore.completeGroup(organiser.id, {
      type: 'draw',
      title: 'Concurrency Draw',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      budgetMinor: 100000,
      currency: 'INR',
      message: 'Concurrent test',
      excludeMode: 'none',
      participants: ids.map((id, idx) => ({
        clientId: `c-${idx + 1}`,
        id,
        userId: idx === 0 ? organiser.id : null,
        name: `Member ${idx + 1}`,
        email: idx === 0 ? organiser.email : null,
        participatesInDraw: true,
        isOrganiser: idx === 0,
        inviteTokenHash: tokens[idx]!.tokenHash,
      })),
      exclusions: [],
    });

    return { db, organiser, group: completed.group, ids, tokens };
  }

  it('serializes concurrent draw requests via FOR UPDATE so exactly one succeeds and the second sees group_already_drawn', async () => {
    const { db, organiser, group } = await seedGroup(4);
    const drawStore = createDrizzleGroupDrawStore(db);

    const [r1, r2] = await Promise.all([
      drawStore.drawGroup(group.id, organiser.id),
      drawStore.drawGroup(group.id, organiser.id),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual(['drawn', 'group_already_drawn']);

    const assignmentRows = await db
      .select()
      .from(assignments)
      .where(eq(assignments.groupId, group.id));
    expect(assignmentRows).toHaveLength(4);
  });

  it('serializes concurrent redraw requests cleanly without orphaned assignments or skipped drawRound', async () => {
    const { db, organiser, group } = await seedGroup(4);
    const drawStore = createDrizzleGroupDrawStore(db);

    const initial = await drawStore.drawGroup(group.id, organiser.id);
    expect(initial.status).toBe('drawn');

    const [rd1, rd2] = await Promise.all([
      drawStore.redrawGroup(group.id, organiser.id),
      drawStore.redrawGroup(group.id, organiser.id),
    ]);

    expect(rd1.status).toBe('drawn');
    expect(rd2.status).toBe('drawn');
    if (rd1.status === 'drawn' && rd2.status === 'drawn') {
      expect([rd1.drawRound, rd2.drawRound].sort()).toEqual([2, 3]);
    }

    const groupRow = await db.select().from(groups).where(eq(groups.id, group.id)).limit(1);
    expect(groupRow[0]?.drawRound).toBe(3);

    const assignmentRows = await db
      .select()
      .from(assignments)
      .where(eq(assignments.groupId, group.id));
    expect(assignmentRows).toHaveLength(4);
    expect(assignmentRows.every((r) => r.drawRound === 3)).toBe(true);
  });

  it('serializes concurrent participant modification and draw so assignments always match final active drawers', async () => {
    const { db, organiser, group, ids } = await seedGroup(4);
    const drawStore = createDrizzleGroupDrawStore(db);
    const participantStore = createDrizzleParticipantStore(db);

    const [drawRes, updateRes] = await Promise.all([
      drawStore.drawGroup(group.id, organiser.id),
      participantStore.updateParticipant(group.id, organiser.id, ids[3]!, {
        participatesInDraw: false,
      }),
    ]);

    expect(drawRes.status).toBe('drawn');
    const assignmentRows = await db
      .select()
      .from(assignments)
      .where(eq(assignments.groupId, group.id));

    if (updateRes.status === 'updated') {
      // Update acquired lock first -> draw ran on 3 active drawers
      expect(assignmentRows).toHaveLength(3);
    } else {
      // Draw acquired lock first -> update saw drawn group
      expect(updateRes.status).toBe('group_not_editable');
      expect(assignmentRows).toHaveLength(4);
    }
  });

  it('serializes concurrent token rotations and concurrent invitation acceptances', async () => {
    const { db, organiser, group, ids, tokens } = await seedGroup(4);
    const participantStore = createDrizzleParticipantStore(db);
    const invitationStore = createDrizzleInvitationStore(db);

    // Concurrent invitation acceptances on participant 2
    const [a1, a2] = await Promise.all([
      invitationStore.acceptInvitationByTokenHash(tokens[1]!.tokenHash, null),
      invitationStore.acceptInvitationByTokenHash(tokens[1]!.tokenHash, null),
    ]);
    expect(a1.status).toBe('accepted');
    expect(a2.status).toBe('accepted');

    // Concurrent token rotations on participant 3
    const rotA = createInviteToken(SECRET).tokenHash;
    const rotB = createInviteToken(SECRET).tokenHash;
    const [r1, r2] = await Promise.all([
      participantStore.rotateParticipantToken(group.id, organiser.id, ids[2]!, rotA),
      participantStore.rotateParticipantToken(group.id, organiser.id, ids[2]!, rotB),
    ]);
    expect(r1.status).toBe('rotated');
    expect(r2.status).toBe('rotated');

    // Original token is invalid and exactly one of rotA / rotB is active
    const oldLookup = await invitationStore.findInvitationByTokenHash(tokens[2]!.tokenHash);
    expect(oldLookup.status).toBe('not_found');

    const row = await db
      .select({ hash: participants.inviteTokenHash })
      .from(participants)
      .where(eq(participants.id, ids[2]!))
      .limit(1);
    expect([rotA, rotB]).toContain(row[0]?.hash);
  });

  it('rolls back partial writes cleanly when an intentional error occurs mid-transaction', async () => {
    const { db, organiser } = await seedGroup(4);

    await expect(
      db.transaction(async (tx) => {
        await tx.insert(groups).values({
          organiserUserId: organiser.id,
          type: 'draw',
          status: 'open',
          title: 'Should Rollback',
          occasion: 'Secret Santa',
        });
        throw new Error('Intentional mid-transaction failure');
      }),
    ).rejects.toThrow('Intentional mid-transaction failure');

    const allGroups = await db.select().from(groups);
    expect(allGroups.some((g) => g.title === 'Should Rollback')).toBe(false);
  });
});
