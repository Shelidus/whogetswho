import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDrizzleSessionStore } from '@/lib/auth/session';
import { createInviteToken } from '@/lib/auth/tokens';
import { assignments, groups, participants, wishlistItems } from '@/lib/db/schema';
import { createDrizzleGroupCompletionStore } from '@/lib/groups/completion-drizzle-store';
import { createDrizzleGroupDrawStore } from '@/lib/groups/draw-drizzle-store';
import { createDrizzleGroupStore } from '@/lib/groups/drizzle-store';
import { createDrizzleInvitationStore } from '@/lib/invitations/drizzle-store';
import { createDrizzleRevealStore } from '@/lib/invitations/reveal-drizzle-store';
import { MAX_WISHLIST_ITEMS_PER_LIST } from '@/lib/validation/schemas';
import { createDrizzleWishlistStore } from '@/lib/wishlists/drizzle-store';
import { applyAllMigrations, closeTestDb, getTestDb, resetTestDatabase } from './helpers/test-db';

const SECRET = 'w'.repeat(64);

describe('PostgreSQL integration — Phase 5D.3 Wishlist Management', () => {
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
      '50000000-0000-4000-8000-000000000001',
      '50000000-0000-4000-8000-000000000002',
      '50000000-0000-4000-8000-000000000003',
      '50000000-0000-4000-8000-000000000004',
    ] as const;
    const tokens = ids.map(() => createInviteToken(SECRET));

    const completed = await completionStore.completeGroup(organiser.id, {
      type: options?.type ?? 'draw',
      title: 'Wishlist Test Group',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      budgetMinor: 100000,
      currency: 'INR',
      message: 'Share your gift ideas!',
      excludeMode: 'none',
      participants: ids.map((id, idx) => ({
        clientId: `c-${idx + 1}`,
        id,
        userId: idx === 0 ? organiser.id : null,
        name: `Participant ${idx + 1}`,
        email: `p${idx + 1}@example.com`,
        participatesInDraw: options?.optOutSecond && idx === 1 ? false : true,
        isOrganiser: idx === 0,
        inviteTokenHash: tokens[idx]!.tokenHash,
      })),
      exclusions: [],
    });

    return {
      db,
      organiser,
      groupId: completed.group.id,
      ids,
      tokens,
    };
  }

  it('auto-creates own wishlist, updates title, and performs item CRUD', async () => {
    const { db, tokens } = await seedGroup();
    const store = createDrizzleWishlistStore(db);
    const now = new Date('2026-12-24T10:00:00.000Z');

    const own = await store.getOwnWishlist({ tokenHash: tokens[1]!.tokenHash, now });
    expect(own.status).toBe('ok');
    if (own.status !== 'ok') return;
    expect(own.wishlist.title).toBe('My wish list');
    expect(own.wishlist.items).toEqual([]);

    const updatedTitle = await store.updateOwnWishlistTitle({
      tokenHash: tokens[1]!.tokenHash,
      title: 'Winter Favorites',
      now,
    });
    expect(updatedTitle.status).toBe('ok');
    if (updatedTitle.status !== 'ok') return;
    expect(updatedTitle.wishlist.title).toBe('Winter Favorites');

    const added = await store.addWishlistItem({
      tokenHash: tokens[1]!.tokenHash,
      title: 'Mechanical Keyboard',
      url: 'https://example.com/kb',
      priceMinor: 499900,
      notes: 'Tactile switches',
      now,
    });
    expect(added.status).toBe('ok');
    if (added.status !== 'ok') return;
    expect(added.wishlist.items).toHaveLength(1);
    expect(added.item.title).toBe('Mechanical Keyboard');

    const edited = await store.updateWishlistItem({
      tokenHash: tokens[1]!.tokenHash,
      itemId: added.item.id,
      title: 'Compact Mechanical Keyboard',
      priceMinor: 450000,
      now,
    });
    expect(edited.status).toBe('ok');
    if (edited.status !== 'ok') return;
    expect(edited.item.title).toBe('Compact Mechanical Keyboard');
    expect(edited.item.priceMinor).toBe(450000);

    const removed = await store.deleteWishlistItem({
      tokenHash: tokens[1]!.tokenHash,
      itemId: added.item.id,
      now,
    });
    expect(removed.status).toBe('ok');
    if (removed.status !== 'ok') return;
    expect(removed.wishlist.items).toHaveLength(0);
  });

  it('enforces the 50-item limit even under concurrent additions', async () => {
    const { db, tokens } = await seedGroup();
    const store = createDrizzleWishlistStore(db);
    const now = new Date('2026-12-24T10:00:00.000Z');

    const own = await store.getOwnWishlist({ tokenHash: tokens[0]!.tokenHash, now });
    expect(own.status).toBe('ok');
    if (own.status !== 'ok') return;

    await db.insert(wishlistItems).values(
      Array.from({ length: MAX_WISHLIST_ITEMS_PER_LIST - 1 }, (_, idx) => ({
        wishlistId: own.wishlist.id,
        title: `Seed Item ${idx + 1}`,
        sortOrder: idx,
        createdAt: now,
      })),
    );

    const [first, second] = await Promise.all([
      store.addWishlistItem({ tokenHash: tokens[0]!.tokenHash, title: 'Race A', now }),
      store.addWishlistItem({ tokenHash: tokens[0]!.tokenHash, title: 'Race B', now }),
    ]);

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual(['item_limit_reached', 'ok']);

    const after = await store.getOwnWishlist({ tokenHash: tokens[0]!.tokenHash, now });
    expect(after.status).toBe('ok');
    if (after.status === 'ok') {
      expect(after.wishlist.items).toHaveLength(MAX_WISHLIST_ITEMS_PER_LIST);
    }
  });

  it('prevents cross-participant and cross-group item modification or deletion', async () => {
    const { db, tokens } = await seedGroup();
    const store = createDrizzleWishlistStore(db);
    const now = new Date('2026-12-24T10:00:00.000Z');

    const added = await store.addWishlistItem({
      tokenHash: tokens[0]!.tokenHash,
      title: 'Private Item',
      now,
    });
    expect(added.status).toBe('ok');
    if (added.status !== 'ok') return;

    const crossEdit = await store.updateWishlistItem({
      tokenHash: tokens[1]!.tokenHash,
      itemId: added.item.id,
      title: 'Hijacked',
      now,
    });
    expect(crossEdit.status).toBe('item_not_found');

    const crossDelete = await store.deleteWishlistItem({
      tokenHash: tokens[1]!.tokenHash,
      itemId: added.item.id,
      now,
    });
    expect(crossDelete.status).toBe('item_not_found');
  });

  it('rejects mutations on archived groups while keeping own wishlist readable', async () => {
    const { db, groupId, tokens } = await seedGroup();
    const store = createDrizzleWishlistStore(db);
    const now = new Date('2026-12-24T10:00:00.000Z');

    await store.addWishlistItem({ tokenHash: tokens[0]!.tokenHash, title: 'Before Archive', now });
    await db.update(groups).set({ status: 'archived' }).where(eq(groups.id, groupId));

    const own = await store.getOwnWishlist({ tokenHash: tokens[0]!.tokenHash, now });
    expect(own.status).toBe('ok');

    const titleUpdate = await store.updateOwnWishlistTitle({
      tokenHash: tokens[0]!.tokenHash,
      title: 'After Archive',
      now,
    });
    expect(titleUpdate.status).toBe('group_not_editable');

    const addAttempt = await store.addWishlistItem({
      tokenHash: tokens[0]!.tokenHash,
      title: 'Blocked',
      now,
    });
    expect(addAttempt.status).toBe('group_not_editable');
  });

  it('enforces draw-group recipient visibility, reveal wishlist hydration, and organiser privacy', async () => {
    const { db, organiser, groupId, ids, tokens } = await seedGroup({ optOutSecond: true });
    const drawStore = createDrizzleGroupDrawStore(db);
    const inviteStore = createDrizzleInvitationStore(db);
    const revealStore = createDrizzleRevealStore(db);
    const wishlistStore = createDrizzleWishlistStore(db);
    const groupStore = createDrizzleGroupStore(db);
    const now = new Date('2026-12-24T10:00:00.000Z');

    // Pending participant cannot view recipient wishlist even before/after draw.
    const pendingView = await wishlistStore.getRecipientWishlist({
      tokenHash: tokens[0]!.tokenHash,
      now,
    });
    expect(pendingView.status).toBe('invitation_not_accepted');

    await inviteStore.acceptInvitationByTokenHash(tokens[0]!.tokenHash, null);
    await inviteStore.acceptInvitationByTokenHash(tokens[1]!.tokenHash, null);
    await inviteStore.acceptInvitationByTokenHash(tokens[2]!.tokenHash, null);
    await inviteStore.acceptInvitationByTokenHash(tokens[3]!.tokenHash, null);

    // Undrawn group rejects recipient wishlist lookup.
    const undrawnView = await wishlistStore.getRecipientWishlist({
      tokenHash: tokens[0]!.tokenHash,
      now,
    });
    expect(undrawnView.status).toBe('group_not_drawn');

    // Seed wishlist items for participants 3 & 4 so whichever participant 1 draws has items.
    await wishlistStore.addWishlistItem({
      tokenHash: tokens[2]!.tokenHash,
      title: 'Tea Sampler',
      notes: 'Oolong or Darjeeling',
      now,
    });
    await wishlistStore.addWishlistItem({
      tokenHash: tokens[3]!.tokenHash,
      title: 'Tea Sampler',
      notes: 'Oolong or Darjeeling',
      now,
    });

    const drawn = await drawStore.drawGroup(groupId, organiser.id);
    expect(drawn.status).toBe('drawn');

    // Non-draw participant cannot view recipient wishlist.
    const nonDrawView = await wishlistStore.getRecipientWishlist({
      tokenHash: tokens[1]!.tokenHash,
      now,
    });
    expect(nonDrawView.status).toBe('participant_not_in_draw');

    const [assignment] = await db
      .select({ receiverId: assignments.receiverId })
      .from(assignments)
      .where(and(eq(assignments.groupId, groupId), eq(assignments.giverId, ids[0])))
      .limit(1);
    expect(assignment).toBeTruthy();

    // Authorised recipient lookup succeeds.
    const recipientView = await wishlistStore.getRecipientWishlist({
      tokenHash: tokens[0]!.tokenHash,
      now,
    });
    expect(recipientView.status).toBe('ok');
    if (recipientView.status === 'ok') {
      expect(recipientView.wishlist.participantId).toBe(assignment!.receiverId);
      expect(recipientView.wishlist.items[0]?.title).toBe('Tea Sampler');
      expect(JSON.stringify(recipientView.wishlist)).not.toContain('@example.com');
      expect(JSON.stringify(recipientView.wishlist)).not.toContain('reservedByParticipantId');
    }

    // Requesting a non-assigned participant is rejected.
    const wrongRecipientId = ids.find((id) => id !== assignment!.receiverId)!;
    const forbiddenView = await wishlistStore.getRecipientWishlist({
      tokenHash: tokens[0]!.tokenHash,
      recipientParticipantId: wrongRecipientId,
      now,
    });
    expect(forbiddenView.status).toBe('forbidden_recipient');

    // Reveal also hydrates the recipient's wishlist items.
    const revealResult = await revealStore.revealAssignmentByTokenHash(tokens[0]!.tokenHash);
    expect(revealResult.status).toBe('revealed');
    if (revealResult.status === 'revealed') {
      expect(revealResult.data.recipient.wishlist.items[0]?.title).toBe('Tea Sampler');
    }

    // Peer listing is disabled for draw groups.
    const peersResult = await wishlistStore.listWishlistPeers({
      tokenHash: tokens[0]!.tokenHash,
      now,
    });
    expect(peersResult.status).toBe('unsupported_group_mode');

    // Organiser group endpoints do not expose assignments or wishlist items.
    const organiserGroup = await groupStore.findOwnedGroup(groupId, organiser.id);
    expect(JSON.stringify(organiserGroup)).not.toContain('Tea Sampler');
    expect(JSON.stringify(organiserGroup)).not.toContain('receiverId');
  });

  it('supports peer browsing and recipient wishlist viewing in wishlist_only groups', async () => {
    const { db, ids, tokens } = await seedGroup({ type: 'wishlist_only' });
    const inviteStore = createDrizzleInvitationStore(db);
    const wishlistStore = createDrizzleWishlistStore(db);
    const now = new Date('2026-12-24T10:00:00.000Z');

    // Pending participant cannot list peers.
    const pendingPeers = await wishlistStore.listWishlistPeers({
      tokenHash: tokens[0]!.tokenHash,
      now,
    });
    expect(pendingPeers.status).toBe('invitation_not_accepted');

    await inviteStore.acceptInvitationByTokenHash(tokens[0]!.tokenHash, null);
    await wishlistStore.addWishlistItem({
      tokenHash: tokens[2]!.tokenHash,
      title: 'Sketchbook',
      now,
    });

    const peers = await wishlistStore.listWishlistPeers({
      tokenHash: tokens[0]!.tokenHash,
      now,
    });
    expect(peers.status).toBe('ok');
    if (peers.status === 'ok') {
      expect(peers.peers.map((p) => p.id)).not.toContain(ids[0]);
      expect(peers.peers).toHaveLength(3);
    }

    // Missing recipientParticipantId in wishlist_only mode returns recipient_required.
    const missingRecipient = await wishlistStore.getRecipientWishlist({
      tokenHash: tokens[0]!.tokenHash,
      now,
    });
    expect(missingRecipient.status).toBe('recipient_required');

    // Viewing own wishlist via recipient endpoint is forbidden.
    const selfRecipient = await wishlistStore.getRecipientWishlist({
      tokenHash: tokens[0]!.tokenHash,
      recipientParticipantId: ids[0],
      now,
    });
    expect(selfRecipient.status).toBe('forbidden_recipient');

    // Viewing another participant's wishlist succeeds.
    const peerWishlist = await wishlistStore.getRecipientWishlist({
      tokenHash: tokens[0]!.tokenHash,
      recipientParticipantId: ids[2],
      now,
    });
    expect(peerWishlist.status).toBe('ok');
    if (peerWishlist.status === 'ok') {
      expect(peerWishlist.wishlist.participantId).toBe(ids[2]);
      expect(peerWishlist.wishlist.items[0]?.title).toBe('Sketchbook');
    }

    // Ensure no unexpected participant emails leaked.
    const [p3] = await db
      .select({ email: participants.email })
      .from(participants)
      .where(eq(participants.id, ids[2]))
      .limit(1);
    expect(p3?.email).toBe('p3@example.com');
    expect(JSON.stringify(peerWishlist)).not.toContain('p3@example.com');
  });
});
