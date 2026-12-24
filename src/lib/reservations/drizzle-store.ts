import { and, eq, inArray } from 'drizzle-orm';

import { getDb } from '@/lib/db';
import {
  assignments,
  giftReservations,
  groups,
  participants,
  wishlistItems,
  wishlists,
} from '@/lib/db/schema';
import type {
  CancelWishlistReservationStoreResult,
  ReservationStore,
  ReserveWishlistItemStoreResult,
} from '@/lib/reservations/types';

type DbClient = ReturnType<typeof getDb>;
type DbTransaction = Parameters<Parameters<DbClient['transaction']>[0]>[0];

interface ResolvedParticipantContext {
  participantId: string;
  groupId: string;
}

interface LockedParticipantState {
  inviteStatus: 'pending' | 'joined' | 'opened_reveal';
  participatesInDraw: boolean;
  revealedAt: Date | null;
}

async function resolveParticipantByTokenHash(
  tx: DbTransaction,
  tokenHash: string,
): Promise<ResolvedParticipantContext | null> {
  const rows = await tx
    .select({
      participantId: participants.id,
      groupId: participants.groupId,
    })
    .from(participants)
    .where(eq(participants.inviteTokenHash, tokenHash))
    .limit(1);

  return rows[0] ?? null;
}

async function readLockedParticipantByTokenHash(
  tx: DbTransaction,
  participantId: string,
  tokenHash: string,
): Promise<LockedParticipantState | null> {
  const rows = await tx
    .select({
      inviteStatus: participants.inviteStatus,
      participatesInDraw: participants.participatesInDraw,
      revealedAt: participants.revealedAt,
    })
    .from(participants)
    .where(and(eq(participants.id, participantId), eq(participants.inviteTokenHash, tokenHash)))
    .limit(1);

  return rows[0] ?? null;
}

async function lockGroupForUpdate(
  tx: DbTransaction,
  groupId: string,
): Promise<{
  id: string;
  status: 'draft' | 'open' | 'drawn' | 'archived';
  type: 'draw' | 'wishlist_only';
  drawRound: number;
} | null> {
  const rows = await tx
    .select({
      id: groups.id,
      status: groups.status,
      type: groups.type,
      drawRound: groups.drawRound,
    })
    .from(groups)
    .where(eq(groups.id, groupId))
    .for('update');

  return rows[0] ?? null;
}

export function createDrizzleReservationStore(db: DbClient = getDb()): ReservationStore {
  return {
    async reserveItem({ tokenHash, itemId, now }): Promise<ReserveWishlistItemStoreResult> {
      return db.transaction(async (tx) => {
        const ctx = await resolveParticipantByTokenHash(tx, tokenHash);
        if (!ctx) {
          return { status: 'invalid_token' };
        }

        const lockedGroup = await lockGroupForUpdate(tx, ctx.groupId);
        if (!lockedGroup) {
          return { status: 'invalid_token' };
        }

        const participant = await readLockedParticipantByTokenHash(
          tx,
          ctx.participantId,
          tokenHash,
        );
        if (!participant) {
          return { status: 'invalid_token' };
        }

        if (lockedGroup.status === 'archived') {
          return { status: 'group_not_editable' };
        }

        if (participant.inviteStatus === 'pending') {
          return { status: 'invitation_not_accepted' };
        }

        const itemRows = await tx
          .select({
            itemId: wishlistItems.id,
            ownerParticipantId: wishlists.participantId,
          })
          .from(wishlistItems)
          .innerJoin(wishlists, eq(wishlistItems.wishlistId, wishlists.id))
          .where(and(eq(wishlistItems.id, itemId), eq(wishlists.groupId, ctx.groupId)))
          .limit(1);

        const targetItem = itemRows[0];
        if (!targetItem || !targetItem.ownerParticipantId) {
          return { status: 'item_not_found' };
        }

        if (targetItem.ownerParticipantId === ctx.participantId) {
          return { status: 'cannot_reserve_own_wishlist' };
        }

        if (lockedGroup.type === 'draw') {
          if (lockedGroup.status !== 'drawn' || lockedGroup.drawRound < 1) {
            return { status: 'group_not_drawn' };
          }

          if (!participant.participatesInDraw) {
            return { status: 'participant_not_in_draw' };
          }

          if (participant.inviteStatus !== 'opened_reveal' || participant.revealedAt === null) {
            return { status: 'assignment_not_revealed' };
          }

          const assignmentRows = await tx
            .select({ id: assignments.id })
            .from(assignments)
            .where(
              and(
                eq(assignments.groupId, ctx.groupId),
                eq(assignments.giverId, ctx.participantId),
                eq(assignments.receiverId, targetItem.ownerParticipantId),
                eq(assignments.drawRound, lockedGroup.drawRound),
              ),
            )
            .limit(1);

          if (!assignmentRows[0]) {
            return { status: 'forbidden_recipient' };
          }
        }

        const insertedRows = await tx
          .insert(giftReservations)
          .values({
            itemId: targetItem.itemId,
            reservedByParticipantId: ctx.participantId,
            createdAt: now,
          })
          .onConflictDoNothing({ target: giftReservations.itemId })
          .returning({ id: giftReservations.id });

        if (!insertedRows[0]) {
          return { status: 'already_reserved' };
        }

        return {
          status: 'reserved',
          reservation: {
            itemId: targetItem.itemId,
            isReserved: true,
            reservedByMe: true,
          },
        };
      });
    },

    async cancelReservation({ tokenHash, itemId }): Promise<CancelWishlistReservationStoreResult> {
      return db.transaction(async (tx) => {
        const ctx = await resolveParticipantByTokenHash(tx, tokenHash);
        if (!ctx) {
          return { status: 'invalid_token' };
        }

        const lockedGroup = await lockGroupForUpdate(tx, ctx.groupId);
        if (!lockedGroup) {
          return { status: 'invalid_token' };
        }

        const participant = await readLockedParticipantByTokenHash(
          tx,
          ctx.participantId,
          tokenHash,
        );
        if (!participant) {
          return { status: 'invalid_token' };
        }

        if (lockedGroup.status === 'archived') {
          return { status: 'group_not_editable' };
        }

        if (participant.inviteStatus === 'pending') {
          return { status: 'invitation_not_accepted' };
        }

        const groupItemSubquery = tx
          .select({ id: wishlistItems.id })
          .from(wishlistItems)
          .innerJoin(wishlists, eq(wishlistItems.wishlistId, wishlists.id))
          .where(and(eq(wishlistItems.id, itemId), eq(wishlists.groupId, ctx.groupId)));

        const deletedRows = await tx
          .delete(giftReservations)
          .where(
            and(
              eq(giftReservations.itemId, itemId),
              eq(giftReservations.reservedByParticipantId, ctx.participantId),
              inArray(giftReservations.itemId, groupItemSubquery),
            ),
          )
          .returning({ id: giftReservations.id });

        if (!deletedRows[0]) {
          return { status: 'reservation_not_found' };
        }

        return {
          status: 'cancelled',
          reservation: {
            itemId,
            isReserved: false,
            reservedByMe: false,
          },
        };
      });
    },
  };
}
