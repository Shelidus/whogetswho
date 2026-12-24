import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDrizzleSessionStore } from '@/lib/auth/session';
import { createInviteToken } from '@/lib/auth/tokens';
import { assignments, groups, participants } from '@/lib/db/schema';
import { createDrizzleGroupCompletionStore } from '@/lib/groups/completion-drizzle-store';
import { createDrizzleGroupDrawStore } from '@/lib/groups/draw-drizzle-store';
import { createDrizzleGroupStore } from '@/lib/groups/drizzle-store';
import { createDrizzleInvitationStore } from '@/lib/invitations/drizzle-store';
import { createDrizzleRevealStore } from '@/lib/invitations/reveal-drizzle-store';
import { applyAllMigrations, closeTestDb, getTestDb, resetTestDatabase } from './helpers/test-db';

const SECRET = 'r'.repeat(64);

describe('PostgreSQL integration — Phase 5D.2 Private Assignment Reveal', () => {
  beforeAll(async () => {
    await applyAllMigrations();
  });

  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  async function seedGroup(options?: { type?: 'draw' | 'wishlist_only'; optOutSecond?: boolean }) {
    const db = getTestDb();
    const sessionStore = createDrizzleSessionStore(db);
    const completionStore = createDrizzleGroupCompletionStore(db);
    const organiser = await sessionStore.upsertUserByEmail('org@example.com');

    const ids = [
      '40000000-0000-4000-8000-000000000001',
      '40000000-0000-4000-8000-000000000002',
      '40000000-0000-4000-8000-000000000003',
      '40000000-0000-4000-8000-000000000004',
    ] as const;
    const tokens = ids.map(() => createInviteToken(SECRET));

    const completed = await completionStore.completeGroup(organiser.id, {
      type: options?.type ?? 'draw',
      title: 'Reveal Test Group',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      budgetMinor: 100000,
      currency: 'INR',
      message: 'Happy holidays!',
      excludeMode: 'none',
      participants: ids.map((id, idx) => ({
        clientId: `c-${idx + 1}`,
        id,
        userId: idx === 0 ? organiser.id : null,
        name: `Participant ${idx + 1}`,
        email: idx === 0 ? organiser.email : `p${idx + 1}@example.com`,
        participatesInDraw: options?.optOutSecond && idx === 1 ? false : true,
        isOrganiser: idx === 0,
        inviteTokenHash: tokens[idx]!.tokenHash,
      })),
      exclusions: [],
    });

    return { db, organiser, group: completed.group, ids, tokens };
  }

  it('reveals assignment idempotently, preserves original revealedAt, and never leaks emails or other assignments', async () => {
    const { db, organiser, group, ids, tokens } = await seedGroup();
    const drawStore = createDrizzleGroupDrawStore(db);
    const invitationStore = createDrizzleInvitationStore(db);
    const revealStore = createDrizzleRevealStore(db);
    const groupStore = createDrizzleGroupStore(db);

    // Undrawn group rejected
    await invitationStore.acceptInvitationByTokenHash(tokens[0]!.tokenHash, null);
    expect((await revealStore.revealAssignmentByTokenHash(tokens[0]!.tokenHash)).status).toBe(
      'group_not_drawn',
    );

    const drawRes = await drawStore.drawGroup(group.id, organiser.id);
    expect(drawRes.status).toBe('drawn');

    // Pending participant rejected
    expect((await revealStore.revealAssignmentByTokenHash(tokens[1]!.tokenHash)).status).toBe(
      'invitation_not_accepted',
    );

    // Accept and reveal participant 1
    const first = await revealStore.revealAssignmentByTokenHash(tokens[0]!.tokenHash);
    expect(first.status).toBe('revealed');
    if (first.status !== 'revealed') throw new Error('Expected revealed');

    expect(first.data.recipient.id).not.toBe(ids[0]);
    expect(Object.keys(first.data).sort()).toEqual(['recipient', 'revealedAt']);
    expect(Object.keys(first.data.recipient).sort()).toEqual(['id', 'name', 'wishlist']);
    expect(JSON.stringify(first.data)).not.toContain('example.com');

    // Repeated reveal returns same recipient and exact original revealedAt
    await new Promise((r) => setTimeout(r, 25));
    const second = await revealStore.revealAssignmentByTokenHash(tokens[0]!.tokenHash);
    expect(second.status).toBe('revealed');
    if (second.status === 'revealed') {
      expect(second.data.recipient.id).toBe(first.data.recipient.id);
      expect(second.data.revealedAt).toBe(first.data.revealedAt);
    }

    // Organiser-facing endpoints still expose zero assignments
    const organiserDetail = await groupStore.findOwnedGroup(group.id, organiser.id);
    const organiserRoster = await groupStore.listGroupParticipants(group.id);
    expect(JSON.stringify(organiserDetail)).not.toContain('receiverId');
    expect(JSON.stringify(organiserRoster)).not.toContain('receiverId');
    expect(JSON.stringify(organiserRoster)).not.toContain('revealedAt');
  });

  it('rejects invalid tokens, non-draw participants, wishlist_only groups, archived groups, missing assignments, and old draw_round rows', async () => {
    const { db, organiser, group, ids, tokens } = await seedGroup({ optOutSecond: true });
    const drawStore = createDrizzleGroupDrawStore(db);
    const invitationStore = createDrizzleInvitationStore(db);
    const revealStore = createDrizzleRevealStore(db);
    const groupStore = createDrizzleGroupStore(db);

    // Unknown token
    expect((await revealStore.revealAssignmentByTokenHash('f'.repeat(64))).status).toBe(
      'not_found',
    );

    await drawStore.drawGroup(group.id, organiser.id);

    // Non-draw participant rejected
    await invitationStore.acceptInvitationByTokenHash(tokens[1]!.tokenHash, null);
    expect((await revealStore.revealAssignmentByTokenHash(tokens[1]!.tokenHash)).status).toBe(
      'participant_not_in_draw',
    );

    // Old drawRound mismatch rejected
    await invitationStore.acceptInvitationByTokenHash(tokens[0]!.tokenHash, null);
    await db
      .update(assignments)
      .set({ drawRound: 0 })
      .where(and(eq(assignments.groupId, group.id), eq(assignments.giverId, ids[0])));
    expect((await revealStore.revealAssignmentByTokenHash(tokens[0]!.tokenHash)).status).toBe(
      'assignment_not_found',
    );

    // Missing assignment rejected
    await db
      .delete(assignments)
      .where(and(eq(assignments.groupId, group.id), eq(assignments.giverId, ids[0])));
    expect((await revealStore.revealAssignmentByTokenHash(tokens[0]!.tokenHash)).status).toBe(
      'assignment_not_found',
    );

    // Archived group rejected
    await groupStore.archiveOwnedGroup(group.id, organiser.id);
    expect((await revealStore.revealAssignmentByTokenHash(tokens[0]!.tokenHash)).status).toBe(
      'group_not_editable',
    );

    // wishlist_only group rejected
    await resetTestDatabase();
    const wl = await seedGroup({ type: 'wishlist_only' });
    await invitationStore.acceptInvitationByTokenHash(wl.tokens[0]!.tokenHash, null);
    expect((await revealStore.revealAssignmentByTokenHash(wl.tokens[0]!.tokenHash)).status).toBe(
      'group_invalid_settings',
    );
  });

  it('serializes concurrent reveals and concurrent redraw + reveal without exposing stale assignments', async () => {
    const { db, organiser, group, ids, tokens } = await seedGroup();
    const drawStore = createDrizzleGroupDrawStore(db);
    const invitationStore = createDrizzleInvitationStore(db);
    const revealStore = createDrizzleRevealStore(db);

    await drawStore.drawGroup(group.id, organiser.id);
    await invitationStore.acceptInvitationByTokenHash(tokens[0]!.tokenHash, null);

    // Concurrent reveal requests produce identical recipient & revealedAt
    const [rev1, rev2] = await Promise.all([
      revealStore.revealAssignmentByTokenHash(tokens[0]!.tokenHash),
      revealStore.revealAssignmentByTokenHash(tokens[0]!.tokenHash),
    ]);
    expect(rev1.status).toBe('revealed');
    expect(rev2.status).toBe('revealed');
    if (rev1.status === 'revealed' && rev2.status === 'revealed') {
      expect(rev1.data.recipient.id).toBe(rev2.data.recipient.id);
      expect(rev1.data.revealedAt).toBe(rev2.data.revealedAt);
    }

    // Concurrent redraw and reveal: reveal must match either round 1 (before redraw) or round 2 (after redraw)
    const [redrawRes, revAfter] = await Promise.all([
      drawStore.redrawGroup(group.id, organiser.id),
      revealStore.revealAssignmentByTokenHash(tokens[0]!.tokenHash),
    ]);
    expect(redrawRes.status).toBe('drawn');
    expect(revAfter.status).toBe('revealed');

    // Subsequent reveal MUST return the final round-2 assignment
    const finalRev = await revealStore.revealAssignmentByTokenHash(tokens[0]!.tokenHash);
    expect(finalRev.status).toBe('revealed');

    const dbAssignment = await db
      .select()
      .from(assignments)
      .where(and(eq(assignments.groupId, group.id), eq(assignments.giverId, ids[0])))
      .limit(1);
    const dbGroup = await db.select().from(groups).where(eq(groups.id, group.id)).limit(1);
    const dbParticipant = await db
      .select()
      .from(participants)
      .where(eq(participants.id, ids[0]))
      .limit(1);

    expect(dbGroup[0]?.drawRound).toBe(2);
    expect(dbAssignment[0]?.drawRound).toBe(2);
    expect(dbParticipant[0]?.inviteStatus).toBe('opened_reveal');
    if (finalRev.status === 'revealed') {
      expect(finalRev.data.recipient.id).toBe(dbAssignment[0]?.receiverId);
    }
  });
});
