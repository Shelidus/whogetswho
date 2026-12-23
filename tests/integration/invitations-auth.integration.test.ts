import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createSessionForEmail,
  getSessionFromToken,
  readCookieFromHeader,
  SESSION_COOKIE_NAME,
  createDrizzleSessionStore,
} from '@/lib/auth/session';
import { createInviteToken, hashInviteToken } from '@/lib/auth/tokens';
import { inviteDeliveries, participants } from '@/lib/db/schema';
import { createDrizzleExclusionStore } from '@/lib/exclusions/drizzle-store';
import { createDrizzleGroupStore } from '@/lib/groups/drizzle-store';
import { createDrizzleInviteDeliveryStore } from '@/lib/invitations/delivery-drizzle-store';
import { sendInvitationEmail } from '@/lib/invitations/delivery-service';
import { createDrizzleInvitationStore } from '@/lib/invitations/drizzle-store';
import type { MailProvider } from '@/lib/mail/provider';
import { createDrizzleParticipantStore } from '@/lib/participants/drizzle-store';
import { applyAllMigrations, closeTestDb, getTestDb, resetTestDatabase } from './helpers/test-db';

const INVITE_SECRET = 'i'.repeat(64);
const SESSION_SECRET = 's'.repeat(64);

describe('PostgreSQL integration — D. Invitations & E. Authentication/sessions', () => {
  beforeAll(async () => {
    await applyAllMigrations();
  });

  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it('stores only token hashes, invalidates rotated tokens, accepts idempotently with optional user linking, and logs metadata-only deliveries', async () => {
    const db = getTestDb();
    const sessionStore = createDrizzleSessionStore(db);
    const groupStore = createDrizzleGroupStore(db);
    const participantStore = createDrizzleParticipantStore(db);
    const invitationStore = createDrizzleInvitationStore(db);
    const deliveryStore = createDrizzleInviteDeliveryStore(db);

    const organiser = await sessionStore.upsertUserByEmail('org@example.com');
    const inviteeUser = await sessionStore.upsertUserByEmail('sam@example.com');
    const group = await groupStore.createGroup(organiser.id, {
      type: 'draw',
      title: 'Holiday Swap',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      budgetMinor: 50000,
      currency: 'INR',
      message: 'Join us!',
      excludeMode: 'none',
    });

    const initialPair = createInviteToken(INVITE_SECRET);
    const created = await participantStore.createParticipant(group.id, organiser.id, {
      name: 'Sam',
      email: 'sam@example.com',
      participatesInDraw: true,
      inviteTokenHash: initialPair.tokenHash,
    });
    if (created.status !== 'created') throw new Error('Expected created');

    // DB stores hash, never raw token
    const dbParticipant = await db
      .select()
      .from(participants)
      .where(eq(participants.id, created.participant.id))
      .limit(1);
    expect(dbParticipant[0]?.inviteTokenHash).toBe(initialPair.tokenHash);
    expect(dbParticipant[0]?.inviteTokenHash).not.toBe(initialPair.token);

    // Send invite rotates token and records metadata-only audit row
    let sentInviteUrl = '';
    const captureMail: MailProvider = {
      async send(msg) {
        sentInviteUrl = msg.text;
        return { id: 'msg-123', provider: 'mailpit' };
      },
    };
    await sendInvitationEmail(
      deliveryStore,
      captureMail,
      'mailpit',
      {
        groupId: group.id,
        organiserUserId: organiser.id,
        participantId: created.participant.id,
      },
      {
        inviteTokenSecret: INVITE_SECRET,
        appOrigin: 'http://localhost:3000',
      },
    );

    // Old token is invalidated immediately
    const oldLookup = await invitationStore.findInvitationByTokenHash(initialPair.tokenHash);
    expect(oldLookup.status).toBe('not_found');

    // Extract new token from fragment in captured mail text
    const fragmentMatch = sentInviteUrl.match(/\/i#([A-Za-z0-9_-]+)/);
    expect(fragmentMatch?.[1]).toBeTruthy();
    const newTokenHash = hashInviteToken(fragmentMatch![1]!, INVITE_SECRET);

    // Accept idempotently without an account first, then with matching email user
    const accept1 = await invitationStore.acceptInvitationByTokenHash(newTokenHash, null);
    expect(accept1.status).toBe('accepted');
    if (accept1.status === 'accepted') {
      expect(accept1.participant.inviteStatus).toBe('joined');
    }

    const accept2 = await invitationStore.acceptInvitationByTokenHash(newTokenHash, {
      id: inviteeUser.id,
      email: inviteeUser.email,
    });
    expect(accept2.status).toBe('accepted');

    const afterAccept = await db
      .select()
      .from(participants)
      .where(eq(participants.id, created.participant.id))
      .limit(1);
    expect(afterAccept[0]?.userId).toBe(inviteeUser.id);
    expect(afterAccept[0]?.revealedAt).toBeNull();

    // Delivery audit row stores metadata only (no raw tokens/URLs/emails)
    const auditRows = await db
      .select()
      .from(inviteDeliveries)
      .where(eq(inviteDeliveries.participantId, created.participant.id));
    expect(auditRows).toHaveLength(1);
    const serializedAudit = JSON.stringify(auditRows[0]);
    expect(serializedAudit).not.toContain('sam@example.com');
    expect(serializedAudit).not.toContain(fragmentMatch![1]!);
    expect(serializedAudit).not.toContain('/i#');
  });

  it('persists sessions, rejects expired sessions, handles malformed cookies, and enforces group ownership', async () => {
    const db = getTestDb();
    const sessionStore = createDrizzleSessionStore(db);
    const groupStore = createDrizzleGroupStore(db);
    const exclusionStore = createDrizzleExclusionStore(db);

    const now = new Date('2026-12-23T12:00:00Z');
    const session = await createSessionForEmail('owner@example.com', {
      store: sessionStore,
      sessionSecret: SESSION_SECRET,
      now,
    });

    const valid = await getSessionFromToken(session.rawToken, {
      store: sessionStore,
      sessionSecret: SESSION_SECRET,
      now: new Date(now.getTime() + 60_000),
    });
    expect(valid?.user.email).toBe('owner@example.com');

    // Expired session rejected
    const expired = await getSessionFromToken(session.rawToken, {
      store: sessionStore,
      sessionSecret: SESSION_SECRET,
      now: new Date(session.expiresAt.getTime() + 1_000),
    });
    expect(expired).toBeNull();

    // Malformed cookie returns null cleanly
    expect(readCookieFromHeader(`${SESSION_COOKIE_NAME}=%E0%A4%A`, SESSION_COOKIE_NAME)).toBeNull();

    // Ownership enforcement across users
    const otherUser = await sessionStore.upsertUserByEmail('stranger@example.com');
    const ownedGroup = await groupStore.createGroup(session.user.id, {
      type: 'draw',
      title: 'Private Group',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      budgetMinor: 50000,
      currency: 'INR',
      message: 'Private!',
      excludeMode: 'none',
    });

    expect(await groupStore.findOwnedGroup(ownedGroup.id, session.user.id)).not.toBeNull();
    expect(await groupStore.findOwnedGroup(ownedGroup.id, otherUser.id)).toBeNull();

    const foreignExclusions = await exclusionStore.getExclusions(ownedGroup.id, otherUser.id);
    expect(foreignExclusions.status).toBe('group_not_found');
  });
});
