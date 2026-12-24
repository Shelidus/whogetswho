import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDrizzleSessionStore } from '@/lib/auth/session';
import { createInviteToken } from '@/lib/auth/tokens';
import { assignments, exclusions, giftReservations, groups } from '@/lib/db/schema';
import { createDrizzleGroupCompletionStore } from '@/lib/groups/completion-drizzle-store';
import { createDrizzleGroupDrawStore } from '@/lib/groups/draw-drizzle-store';
import { createDrizzleGroupStore } from '@/lib/groups/drizzle-store';
import { createDrizzleInvitationStore } from '@/lib/invitations/drizzle-store';
import { createDrizzleRevealStore } from '@/lib/invitations/reveal-drizzle-store';
import { createDrizzleReservationStore } from '@/lib/reservations/drizzle-store';
import { createDrizzleWishlistStore } from '@/lib/wishlists/drizzle-store';
import { applyAllMigrations, closeTestDb, getTestDb, resetTestDatabase } from './helpers/test-db';

const SECRET = 'g'.repeat(64);

describe('PostgreSQL integration — Phase 5D.4 Gift Reservations', () => {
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
      '60000000-0000-4000-8000-000000000001',
      '60000000-0000-4000-8000-000000000002',
      '60000000-0000-4000-8000-000000000003',
      '60000000-0000-4000-8000-000000000004',
    ] as const;
    const tokens = ids.map(() => createInviteToken(SECRET));

    const completed = await completionStore.completeGroup(organiser.id, {
      type: options?.type ?? 'draw',
      title: 'Reservations Test Group',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      budgetMinor: 100000,
      currency: 'INR',
      message: 'Reserve gifts privately!',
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

  it('enforces draw-group reveal requirement, recipient scoping, owner/organiser privacy, and cancellation', async () => {
    const { db, organiser, groupId, ids, tokens } = await seedGroup({ optOutSecond: true });
    const drawStore = createDrizzleGroupDrawStore(db);
    const inviteStore = createDrizzleInvitationStore(db);
    const revealStore = createDrizzleRevealStore(db);
    const wishlistStore = createDrizzleWishlistStore(db);
    const reservationStore = createDrizzleReservationStore(db);
    const groupStore = createDrizzleGroupStore(db);
    const now = new Date('2026-12-24T10:30:00.000Z');

    for (const token of tokens) {
      await inviteStore.acceptInvitationByTokenHash(token.tokenHash, null);
    }

    // Add one wishlist item to each participant so any assigned recipient has an item.
    const itemIdsByParticipant = new Map<string, string>();
    for (let idx = 0; idx < ids.length; idx += 1) {
      const added = await wishlistStore.addWishlistItem({
        tokenHash: tokens[idx]!.tokenHash,
        title: `Gift for P${idx + 1}`,
        now,
      });
      if (added.status !== 'ok') throw new Error('Expected item to be added');
      itemIdsByParticipant.set(ids[idx]!, added.item.id);
    }

    // Undrawn group rejects reservation.
    expect(
      (
        await reservationStore.reserveItem({
          tokenHash: tokens[0]!.tokenHash,
          itemId: itemIdsByParticipant.get(ids[2])!,
          now,
        })
      ).status,
    ).toBe('group_not_drawn');

    const drawn = await drawStore.drawGroup(groupId, organiser.id);
    expect(drawn.status).toBe('drawn');

    const [assignment] = await db
      .select({ receiverId: assignments.receiverId })
      .from(assignments)
      .where(and(eq(assignments.groupId, groupId), eq(assignments.giverId, ids[0])))
      .limit(1);
    expect(assignment).toBeTruthy();
    const assignedItemId = itemIdsByParticipant.get(assignment!.receiverId)!;
    const recipientIdx = ids.indexOf(assignment!.receiverId as (typeof ids)[number]);

    // Cannot reserve own item.
    expect(
      (
        await reservationStore.reserveItem({
          tokenHash: tokens[0]!.tokenHash,
          itemId: itemIdsByParticipant.get(ids[0])!,
          now,
        })
      ).status,
    ).toBe('cannot_reserve_own_wishlist');

    // Non-draw participant cannot reserve.
    expect(
      (
        await reservationStore.reserveItem({
          tokenHash: tokens[1]!.tokenHash,
          itemId: assignedItemId,
          now,
        })
      ).status,
    ).toBe('participant_not_in_draw');

    // Draw participant cannot reserve BEFORE revealing their assignment.
    expect(
      (
        await reservationStore.reserveItem({
          tokenHash: tokens[0]!.tokenHash,
          itemId: assignedItemId,
          now,
        })
      ).status,
    ).toBe('assignment_not_revealed');

    // Reveal assignment for participant 0.
    const revealed = await revealStore.revealAssignmentByTokenHash(tokens[0]!.tokenHash);
    expect(revealed.status).toBe('revealed');

    // Cannot reserve a non-assigned participant's item.
    const wrongRecipientId = ids.find((id) => id !== ids[0] && id !== assignment!.receiverId)!;
    expect(
      (
        await reservationStore.reserveItem({
          tokenHash: tokens[0]!.tokenHash,
          itemId: itemIdsByParticipant.get(wrongRecipientId)!,
          now,
        })
      ).status,
    ).toBe('forbidden_recipient');

    // Reserve assigned recipient's item after reveal.
    const reserved = await reservationStore.reserveItem({
      tokenHash: tokens[0]!.tokenHash,
      itemId: assignedItemId,
      now,
    });
    expect(reserved).toEqual({
      status: 'reserved',
      reservation: { itemId: assignedItemId, isReserved: true, reservedByMe: true },
    });

    // Recipient wishlist projection & reveal now reflect isReserved: true, reservedByMe: true,
    // without exposing reservedByParticipantId.
    const recipientView = await wishlistStore.getRecipientWishlist({
      tokenHash: tokens[0]!.tokenHash,
      now,
    });
    expect(recipientView.status).toBe('ok');
    if (recipientView.status === 'ok') {
      expect(recipientView.wishlist.items[0]?.isReserved).toBe(true);
      expect(recipientView.wishlist.items[0]?.reservedByMe).toBe(true);
      expect(JSON.stringify(recipientView.wishlist)).not.toContain('reservedByParticipantId');
    }

    // Wishlist owner still NEVER sees reservation status or actor.
    const ownerView = await wishlistStore.getOwnWishlist({
      tokenHash: tokens[recipientIdx]!.tokenHash,
      now,
    });
    expect(ownerView.status).toBe('ok');
    if (ownerView.status === 'ok') {
      expect(JSON.stringify(ownerView.wishlist)).not.toContain('isReserved');
      expect(JSON.stringify(ownerView.wishlist)).not.toContain('reservedByMe');
      expect(JSON.stringify(ownerView.wishlist)).not.toContain('reservedByParticipantId');
    }

    // Organiser endpoints still NEVER expose reservations.
    const organiserGroup = await groupStore.findOwnedGroup(groupId, organiser.id);
    expect(JSON.stringify(organiserGroup)).not.toContain('giftReservations');
    expect(JSON.stringify(organiserGroup)).not.toContain('reservedByParticipantId');

    // Another participant cannot cancel participant 0's reservation.
    expect(
      (
        await reservationStore.cancelReservation({
          tokenHash: tokens[2]!.tokenHash,
          itemId: assignedItemId,
          now,
        })
      ).status,
    ).toBe('reservation_not_found');

    // Owner of reservation can cancel it cleanly.
    const cancelled = await reservationStore.cancelReservation({
      tokenHash: tokens[0]!.tokenHash,
      itemId: assignedItemId,
      now,
    });
    expect(cancelled).toEqual({
      status: 'cancelled',
      reservation: { itemId: assignedItemId, isReserved: false, reservedByMe: false },
    });

    // Cancelling again returns the same reservation_not_found status.
    expect(
      (
        await reservationStore.cancelReservation({
          tokenHash: tokens[0]!.tokenHash,
          itemId: assignedItemId,
          now,
        })
      ).status,
    ).toBe('reservation_not_found');
  });

  it('supports wishlist_only browsing/reservations, concurrent single-winner reservation, and archived rejection', async () => {
    const { db, groupId, ids, tokens } = await seedGroup({
      type: 'wishlist_only',
      optOutSecond: true,
    });
    const inviteStore = createDrizzleInvitationStore(db);
    const wishlistStore = createDrizzleWishlistStore(db);
    const reservationStore = createDrizzleReservationStore(db);
    const now = new Date('2026-12-24T10:30:00.000Z');

    // Pending participant blocked.
    const added = await wishlistStore.addWishlistItem({
      tokenHash: tokens[2]!.tokenHash,
      title: 'Espresso Cups',
      now,
    });
    if (added.status !== 'ok') throw new Error('Expected item');
    const targetItemId = added.item.id;

    expect(
      (
        await reservationStore.reserveItem({
          tokenHash: tokens[0]!.tokenHash,
          itemId: targetItemId,
          now,
        })
      ).status,
    ).toBe('invitation_not_accepted');

    await inviteStore.acceptInvitationByTokenHash(tokens[0]!.tokenHash, null);
    await inviteStore.acceptInvitationByTokenHash(tokens[1]!.tokenHash, null);

    // Concurrent reservation attempts by P1 (accepted) and P2 (accepted, non-draw):
    // exactly one succeeds and the other sees already_reserved.
    const [r1, r2] = await Promise.all([
      reservationStore.reserveItem({ tokenHash: tokens[0]!.tokenHash, itemId: targetItemId, now }),
      reservationStore.reserveItem({ tokenHash: tokens[1]!.tokenHash, itemId: targetItemId, now }),
    ]);

    const sortedStatuses = [r1.status, r2.status].sort();
    expect(sortedStatuses).toEqual(['already_reserved', 'reserved']);

    const winnerToken = r1.status === 'reserved' ? tokens[0]!.tokenHash : tokens[1]!.tokenHash;
    const loserToken = r1.status === 'reserved' ? tokens[1]!.tokenHash : tokens[0]!.tokenHash;

    // Loser sees isReserved: true, reservedByMe: false!
    const loserView = await wishlistStore.getRecipientWishlist({
      tokenHash: loserToken,
      recipientParticipantId: ids[2],
      now,
    });
    expect(loserView.status).toBe('ok');
    if (loserView.status === 'ok') {
      expect(loserView.wishlist.items[0]?.isReserved).toBe(true);
      expect(loserView.wishlist.items[0]?.reservedByMe).toBe(false);
    }

    // Archived group rejects both create and cancel.
    await db.update(groups).set({ status: 'archived' }).where(eq(groups.id, groupId));
    expect(
      (
        await reservationStore.cancelReservation({
          tokenHash: winnerToken,
          itemId: targetItemId,
          now,
        })
      ).status,
    ).toBe('group_not_editable');
    expect(
      (
        await reservationStore.reserveItem({
          tokenHash: loserToken,
          itemId: targetItemId,
          now,
        })
      ).status,
    ).toBe('group_not_editable');
  });

  it('clears reservations atomically on redraw, preserves them on infeasible redraw, and serializes concurrent redraw + reserve', async () => {
    const { db, organiser, groupId, ids, tokens } = await seedGroup();
    const drawStore = createDrizzleGroupDrawStore(db);
    const inviteStore = createDrizzleInvitationStore(db);
    const revealStore = createDrizzleRevealStore(db);
    const wishlistStore = createDrizzleWishlistStore(db);
    const reservationStore = createDrizzleReservationStore(db);
    const now = new Date('2026-12-24T10:30:00.000Z');

    for (const token of tokens) {
      await inviteStore.acceptInvitationByTokenHash(token.tokenHash, null);
    }

    const itemIds = new Map<string, string>();
    for (let idx = 0; idx < ids.length; idx += 1) {
      const added = await wishlistStore.addWishlistItem({
        tokenHash: tokens[idx]!.tokenHash,
        title: `Round 1 Gift ${idx + 1}`,
        now,
      });
      if (added.status !== 'ok') throw new Error('Expected item');
      itemIds.set(ids[idx]!, added.item.id);
    }

    await drawStore.drawGroup(groupId, organiser.id);
    await revealStore.revealAssignmentByTokenHash(tokens[0]!.tokenHash);
    const [round1Assignment] = await db
      .select({ receiverId: assignments.receiverId })
      .from(assignments)
      .where(and(eq(assignments.groupId, groupId), eq(assignments.giverId, ids[0])))
      .limit(1);
    const round1ItemId = itemIds.get(round1Assignment!.receiverId)!;

    const reserved = await reservationStore.reserveItem({
      tokenHash: tokens[0]!.tokenHash,
      itemId: round1ItemId,
      now,
    });
    expect(reserved.status).toBe('reserved');

    // Infeasible redraw (block P0 from giving to anyone) must preserve existing assignments AND reservations.
    await db.insert(exclusions).values([
      { groupId, giverId: ids[0], excludedReceiverId: ids[1], source: 'manual' },
      { groupId, giverId: ids[0], excludedReceiverId: ids[2], source: 'manual' },
      { groupId, giverId: ids[0], excludedReceiverId: ids[3], source: 'manual' },
    ]);
    const infeasibleRedraw = await drawStore.redrawGroup(groupId, organiser.id);
    expect(infeasibleRedraw.status).toBe('infeasible');

    const preservedReservations = await db.select().from(giftReservations);
    expect(preservedReservations).toHaveLength(1);

    // Remove blocking exclusions and run a valid redraw -> clears reservations atomically.
    await db.delete(exclusions).where(eq(exclusions.groupId, groupId));
    const validRedraw = await drawStore.redrawGroup(groupId, organiser.id);
    expect(validRedraw.status).toBe('drawn');

    const clearedReservations = await db.select().from(giftReservations);
    expect(clearedReservations).toHaveLength(0);

    // Concurrent redraw + reserve: whichever runs, no stale reservation survives into a post-redraw unrevealed state.
    await revealStore.revealAssignmentByTokenHash(tokens[0]!.tokenHash);
    const [round2Assignment] = await db
      .select({ receiverId: assignments.receiverId })
      .from(assignments)
      .where(and(eq(assignments.groupId, groupId), eq(assignments.giverId, ids[0])))
      .limit(1);
    const round2ItemId = itemIds.get(round2Assignment!.receiverId)!;

    const [concurrentRedraw, concurrentReserve] = await Promise.all([
      drawStore.redrawGroup(groupId, organiser.id),
      reservationStore.reserveItem({
        tokenHash: tokens[0]!.tokenHash,
        itemId: round2ItemId,
        now,
      }),
    ]);

    expect(concurrentRedraw.status).toBe('drawn');
    const finalReservations = await db.select().from(giftReservations);
    if (concurrentReserve.status === 'reserved') {
      // Reserve ran BEFORE redraw, so redraw cleared it atomically.
      expect(finalReservations).toHaveLength(0);
    } else {
      // Redraw ran BEFORE reserve, so reserve saw reset reveal state and rejected.
      expect(concurrentReserve.status).toBe('assignment_not_revealed');
      expect(finalReservations).toHaveLength(0);
    }
  });
});
