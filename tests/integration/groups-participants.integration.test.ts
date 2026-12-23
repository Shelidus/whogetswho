import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createInviteToken } from '@/lib/auth/tokens';
import { createDrizzleSessionStore } from '@/lib/auth/session';
import { createDrizzleGroupCompletionStore } from '@/lib/groups/completion-drizzle-store';
import { createDrizzleGroupDrawStore } from '@/lib/groups/draw-drizzle-store';
import { createDrizzleGroupStore } from '@/lib/groups/drizzle-store';
import { createDrizzleParticipantStore } from '@/lib/participants/drizzle-store';
import { applyAllMigrations, closeTestDb, getTestDb, resetTestDatabase } from './helpers/test-db';

const TEST_INVITE_SECRET = 'i'.repeat(64);

describe('PostgreSQL integration — A. Group and participant operations', () => {
  beforeAll(async () => {
    await applyAllMigrations();
  });

  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it('creates groups, manages participant CRUD, enforces duplicate-name & organiser protections', async () => {
    const db = getTestDb();
    const sessionStore = createDrizzleSessionStore(db);
    const groupStore = createDrizzleGroupStore(db);
    const participantStore = createDrizzleParticipantStore(db);

    const organiser = await sessionStore.upsertUserByEmail('organiser@example.com');
    const createdGroup = await groupStore.createGroup(organiser.id, {
      type: 'draw',
      title: 'Winter Exchange',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      budgetMinor: 100000,
      currency: 'INR',
      message: 'Welcome!',
      excludeMode: 'none',
    });
    expect(createdGroup.status).toBe('open');

    const p1 = await participantStore.createParticipant(createdGroup.id, organiser.id, {
      name: 'Alice',
      email: 'alice@example.com',
      participatesInDraw: true,
      inviteTokenHash: createInviteToken(TEST_INVITE_SECRET).tokenHash,
    });
    expect(p1.status).toBe('created');
    if (p1.status !== 'created') throw new Error('Expected created participant');

    // Case-insensitive duplicate name rejected
    const dup = await participantStore.createParticipant(createdGroup.id, organiser.id, {
      name: '  alice ',
      email: null,
      participatesInDraw: true,
      inviteTokenHash: createInviteToken(TEST_INVITE_SECRET).tokenHash,
    });
    expect(dup.status).toBe('duplicate_name');

    // Update participant
    const updated = await participantStore.updateParticipant(
      createdGroup.id,
      organiser.id,
      p1.participant.id,
      { name: 'Alice Updated', email: null },
    );
    expect(updated.status).toBe('updated');
    if (updated.status === 'updated') {
      expect(updated.participant.name).toBe('Alice Updated');
      expect(updated.participant.hasEmail).toBe(false);
    }

    // Delete participant
    const deleted = await participantStore.deleteParticipant(
      createdGroup.id,
      organiser.id,
      p1.participant.id,
    );
    expect(deleted.status).toBe('deleted');
  });

  it('protects organiser participant and assignment-bearing participants from deletion, and enforces 500 cap', async () => {
    const db = getTestDb();
    const sessionStore = createDrizzleSessionStore(db);
    const completionStore = createDrizzleGroupCompletionStore(db);
    const participantStore = createDrizzleParticipantStore(db);
    const drawStore = createDrizzleGroupDrawStore(db);

    const organiser = await sessionStore.upsertUserByEmail('org2@example.com');
    const completed = await completionStore.completeGroup(organiser.id, {
      type: 'draw',
      title: 'Team Draw',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      budgetMinor: 50000,
      currency: 'INR',
      message: 'Happy holidays!',
      excludeMode: 'none',
      participants: [
        {
          clientId: 'org',
          id: '00000000-0000-4000-8000-000000000001',
          userId: organiser.id,
          name: 'Org',
          email: organiser.email,
          participatesInDraw: true,
          isOrganiser: true,
          inviteTokenHash: createInviteToken(TEST_INVITE_SECRET).tokenHash,
        },
        {
          clientId: 'p2',
          id: '00000000-0000-4000-8000-000000000002',
          userId: null,
          name: 'Bob',
          email: null,
          participatesInDraw: true,
          isOrganiser: false,
          inviteTokenHash: createInviteToken(TEST_INVITE_SECRET).tokenHash,
        },
        {
          clientId: 'p3',
          id: '00000000-0000-4000-8000-000000000003',
          userId: null,
          name: 'Carol',
          email: null,
          participatesInDraw: true,
          isOrganiser: false,
          inviteTokenHash: createInviteToken(TEST_INVITE_SECRET).tokenHash,
        },
      ],
      exclusions: [],
    });

    // Organiser cannot be deleted even while open
    const orgDel = await participantStore.deleteParticipant(
      completed.group.id,
      organiser.id,
      '00000000-0000-4000-8000-000000000001',
    );
    expect(orgDel.status).toBe('organiser_protected');

    // Run draw -> non-organiser participant cannot be deleted once drawn
    const drawRes = await drawStore.drawGroup(completed.group.id, organiser.id);
    expect(drawRes.status).toBe('drawn');

    const drawnDel = await participantStore.deleteParticipant(
      completed.group.id,
      organiser.id,
      '00000000-0000-4000-8000-000000000002',
    );
    expect(drawnDel.status).toBe('group_not_editable');

    // Verify 500-participant cap in a separate open group
    const otherParticipants = Array.from({ length: 499 }, (_, idx) => ({
      clientId: `m-${idx + 1}`,
      id: `10000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`,
      userId: null,
      name: `Member ${idx + 1}`,
      email: null,
      participatesInDraw: true,
      isOrganiser: false,
      inviteTokenHash: createInviteToken(TEST_INVITE_SECRET).tokenHash,
    }));
    const fullGroup = await completionStore.completeGroup(organiser.id, {
      type: 'draw',
      title: 'Full 500 Group',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      budgetMinor: 50000,
      currency: 'INR',
      message: 'Big group!',
      excludeMode: 'none',
      participants: [
        {
          clientId: 'org-500',
          id: '10000000-0000-4000-8000-000000000000',
          userId: organiser.id,
          name: 'Org 500',
          email: organiser.email,
          participatesInDraw: true,
          isOrganiser: true,
          inviteTokenHash: createInviteToken(TEST_INVITE_SECRET).tokenHash,
        },
        ...otherParticipants,
      ],
      exclusions: [],
    });

    const overCap = await participantStore.createParticipant(fullGroup.group.id, organiser.id, {
      name: 'Member 501',
      email: null,
      participatesInDraw: true,
      inviteTokenHash: createInviteToken(TEST_INVITE_SECRET).tokenHash,
    });
    expect(overCap.status).toBe('limit_reached');
  });
});
