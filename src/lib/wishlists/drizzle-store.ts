import { and, asc, eq, ne, sql } from 'drizzle-orm';

import { getDb } from '@/lib/db';
import {
  assignments,
  giftReservations,
  groups,
  participants,
  wishlistItems,
  wishlists,
} from '@/lib/db/schema';
import {
  MAX_WISHLIST_ITEMS_PER_LIST,
  type GiverWishlistProjection,
  type OwnerWishlistItemProjection,
  type OwnerWishlistProjection,
} from '@/lib/validation/schemas';
import type {
  AddWishlistItemStoreResult,
  DeleteWishlistItemStoreResult,
  GetOwnWishlistStoreResult,
  GetRecipientWishlistStoreResult,
  ListWishlistPeersStoreResult,
  UpdateOwnWishlistStoreResult,
  UpdateWishlistItemStoreResult,
  WishlistStore,
} from '@/lib/wishlists/types';

type DbClient = ReturnType<typeof getDb>;
type DbTransaction = Parameters<Parameters<DbClient['transaction']>[0]>[0];

interface ResolvedParticipantContext {
  participantId: string;
  participantName: string;
  userId: string | null;
  inviteStatus: 'pending' | 'joined' | 'opened_reveal';
  participatesInDraw: boolean;
  groupId: string;
  groupStatus: 'draft' | 'open' | 'drawn' | 'archived';
  groupType: 'draw' | 'wishlist_only';
  groupDrawRound: number;
}

async function resolveParticipantByTokenHash(
  tx: DbTransaction,
  tokenHash: string,
): Promise<ResolvedParticipantContext | null> {
  const rows = await tx
    .select({
      participantId: participants.id,
      participantName: participants.name,
      userId: participants.userId,
      inviteStatus: participants.inviteStatus,
      participatesInDraw: participants.participatesInDraw,
      groupId: groups.id,
      groupStatus: groups.status,
      groupType: groups.type,
      groupDrawRound: groups.drawRound,
    })
    .from(participants)
    .innerJoin(groups, eq(participants.groupId, groups.id))
    .where(eq(participants.inviteTokenHash, tokenHash))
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

async function ensureOwnWishlistRow(
  tx: DbTransaction,
  ctx: ResolvedParticipantContext,
  now: Date,
  options: { forUpdate: boolean },
): Promise<{
  id: string;
  title: string;
  updatedAt: Date;
}> {
  await tx
    .insert(wishlists)
    .values({
      groupId: ctx.groupId,
      participantId: ctx.participantId,
      userId: ctx.userId,
      title: 'My wish list',
      updatedAt: now,
    })
    .onConflictDoNothing({ target: wishlists.participantId });

  const baseQuery = tx
    .select({
      id: wishlists.id,
      title: wishlists.title,
      updatedAt: wishlists.updatedAt,
    })
    .from(wishlists)
    .where(and(eq(wishlists.participantId, ctx.participantId), eq(wishlists.groupId, ctx.groupId)));

  const rows = options.forUpdate ? await baseQuery.for('update') : await baseQuery.limit(1);
  const row = rows[0];

  if (!row) {
    throw new Error('Failed to load or initialize participant wish list.');
  }

  return row;
}

function mapOwnerItem(row: {
  id: string;
  title: string;
  url: string | null;
  priceMinor: number | null;
  notes: string | null;
  sortOrder: number;
  createdAt: Date;
}): OwnerWishlistItemProjection {
  return {
    id: row.id,
    title: row.title,
    url: row.url ?? null,
    priceMinor: row.priceMinor ?? null,
    notes: row.notes ?? null,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
  };
}

async function loadOwnerWishlistProjection(
  tx: DbTransaction,
  wishlist: { id: string; title: string; updatedAt: Date },
): Promise<OwnerWishlistProjection> {
  const itemRows = await tx
    .select({
      id: wishlistItems.id,
      title: wishlistItems.title,
      url: wishlistItems.url,
      priceMinor: wishlistItems.priceMinor,
      notes: wishlistItems.notes,
      sortOrder: wishlistItems.sortOrder,
      createdAt: wishlistItems.createdAt,
    })
    .from(wishlistItems)
    .where(eq(wishlistItems.wishlistId, wishlist.id))
    .orderBy(asc(wishlistItems.sortOrder), asc(wishlistItems.createdAt), asc(wishlistItems.id));

  return {
    id: wishlist.id,
    title: wishlist.title,
    updatedAt: wishlist.updatedAt.toISOString(),
    items: itemRows.map(mapOwnerItem),
  };
}

export async function loadGiverWishlistProjectionInTx(
  tx: DbTransaction,
  target: {
    groupId: string;
    participantId: string;
    participantName: string;
    callerParticipantId: string;
  },
  now: Date,
): Promise<GiverWishlistProjection> {
  const wishlistRows = await tx
    .select({
      id: wishlists.id,
      title: wishlists.title,
      updatedAt: wishlists.updatedAt,
    })
    .from(wishlists)
    .where(
      and(eq(wishlists.participantId, target.participantId), eq(wishlists.groupId, target.groupId)),
    )
    .limit(1);

  const wishlist = wishlistRows[0];
  if (!wishlist) {
    return {
      participantId: target.participantId,
      participantName: target.participantName,
      title: 'My wish list',
      updatedAt: now.toISOString(),
      items: [],
    };
  }

  const itemRows = await tx
    .select({
      id: wishlistItems.id,
      title: wishlistItems.title,
      url: wishlistItems.url,
      priceMinor: wishlistItems.priceMinor,
      notes: wishlistItems.notes,
      sortOrder: wishlistItems.sortOrder,
      createdAt: wishlistItems.createdAt,
      reservedByParticipantId: giftReservations.reservedByParticipantId,
    })
    .from(wishlistItems)
    .leftJoin(giftReservations, eq(giftReservations.itemId, wishlistItems.id))
    .where(eq(wishlistItems.wishlistId, wishlist.id))
    .orderBy(asc(wishlistItems.sortOrder), asc(wishlistItems.createdAt), asc(wishlistItems.id));

  return {
    participantId: target.participantId,
    participantName: target.participantName,
    title: wishlist.title,
    updatedAt: wishlist.updatedAt.toISOString(),
    items: itemRows.map((row) => ({
      id: row.id,
      title: row.title,
      url: row.url ?? null,
      priceMinor: row.priceMinor ?? null,
      notes: row.notes ?? null,
      sortOrder: row.sortOrder,
      createdAt: row.createdAt.toISOString(),
      isReserved: row.reservedByParticipantId !== null,
      reservedByMe: row.reservedByParticipantId === target.callerParticipantId,
    })),
  };
}

export function createDrizzleWishlistStore(db: DbClient = getDb()): WishlistStore {
  return {
    async getOwnWishlist({ tokenHash, now }): Promise<GetOwnWishlistStoreResult> {
      return db.transaction(async (tx) => {
        const ctx = await resolveParticipantByTokenHash(tx, tokenHash);
        if (!ctx) {
          return { status: 'invalid_token' };
        }

        const wishlist = await ensureOwnWishlistRow(tx, ctx, now, { forUpdate: false });
        const projection = await loadOwnerWishlistProjection(tx, wishlist);

        return { status: 'ok', wishlist: projection };
      });
    },

    async updateOwnWishlistTitle({ tokenHash, title, now }): Promise<UpdateOwnWishlistStoreResult> {
      return db.transaction(async (tx) => {
        const ctx = await resolveParticipantByTokenHash(tx, tokenHash);
        if (!ctx) {
          return { status: 'invalid_token' };
        }

        const lockedGroup = await lockGroupForUpdate(tx, ctx.groupId);
        if (!lockedGroup) {
          return { status: 'invalid_token' };
        }

        if (lockedGroup.status === 'archived') {
          return { status: 'group_not_editable' };
        }

        const wishlist = await ensureOwnWishlistRow(tx, ctx, now, { forUpdate: true });

        const updatedRows = await tx
          .update(wishlists)
          .set({
            title,
            updatedAt: now,
          })
          .where(eq(wishlists.id, wishlist.id))
          .returning({
            id: wishlists.id,
            title: wishlists.title,
            updatedAt: wishlists.updatedAt,
          });

        const updatedWishlist = updatedRows[0] ?? { ...wishlist, title, updatedAt: now };
        const projection = await loadOwnerWishlistProjection(tx, updatedWishlist);

        return { status: 'ok', wishlist: projection };
      });
    },

    async addWishlistItem({
      tokenHash,
      title,
      url,
      priceMinor,
      notes,
      now,
    }): Promise<AddWishlistItemStoreResult> {
      return db.transaction(async (tx) => {
        const ctx = await resolveParticipantByTokenHash(tx, tokenHash);
        if (!ctx) {
          return { status: 'invalid_token' };
        }

        const lockedGroup = await lockGroupForUpdate(tx, ctx.groupId);
        if (!lockedGroup) {
          return { status: 'invalid_token' };
        }

        if (lockedGroup.status === 'archived') {
          return { status: 'group_not_editable' };
        }

        const wishlist = await ensureOwnWishlistRow(tx, ctx, now, { forUpdate: true });

        const statsRows = await tx
          .select({
            itemCount: sql<number>`count(*)::int`,
            maxSortOrder: sql<number | null>`max(${wishlistItems.sortOrder})`,
          })
          .from(wishlistItems)
          .where(eq(wishlistItems.wishlistId, wishlist.id));

        const itemCount = statsRows[0]?.itemCount ?? 0;
        if (itemCount >= MAX_WISHLIST_ITEMS_PER_LIST) {
          return { status: 'item_limit_reached' };
        }

        const nextSortOrder = (statsRows[0]?.maxSortOrder ?? -1) + 1;

        const insertedRows = await tx
          .insert(wishlistItems)
          .values({
            wishlistId: wishlist.id,
            title,
            url: url ?? null,
            priceMinor: priceMinor ?? null,
            notes: notes ?? null,
            sortOrder: nextSortOrder,
            createdAt: now,
          })
          .returning({
            id: wishlistItems.id,
            title: wishlistItems.title,
            url: wishlistItems.url,
            priceMinor: wishlistItems.priceMinor,
            notes: wishlistItems.notes,
            sortOrder: wishlistItems.sortOrder,
            createdAt: wishlistItems.createdAt,
          });

        const insertedItem = insertedRows[0];
        if (!insertedItem) {
          throw new Error('Failed to insert wish list item.');
        }

        const updatedWishlistRows = await tx
          .update(wishlists)
          .set({ updatedAt: now })
          .where(eq(wishlists.id, wishlist.id))
          .returning({
            id: wishlists.id,
            title: wishlists.title,
            updatedAt: wishlists.updatedAt,
          });

        const updatedWishlist = updatedWishlistRows[0] ?? { ...wishlist, updatedAt: now };
        const projection = await loadOwnerWishlistProjection(tx, updatedWishlist);

        return {
          status: 'ok',
          wishlist: projection,
          item: mapOwnerItem(insertedItem),
        };
      });
    },

    async updateWishlistItem({
      tokenHash,
      itemId,
      title,
      url,
      priceMinor,
      notes,
      now,
    }): Promise<UpdateWishlistItemStoreResult> {
      return db.transaction(async (tx) => {
        const ctx = await resolveParticipantByTokenHash(tx, tokenHash);
        if (!ctx) {
          return { status: 'invalid_token' };
        }

        const lockedGroup = await lockGroupForUpdate(tx, ctx.groupId);
        if (!lockedGroup) {
          return { status: 'invalid_token' };
        }

        if (lockedGroup.status === 'archived') {
          return { status: 'group_not_editable' };
        }

        const wishlistRows = await tx
          .select({
            id: wishlists.id,
            title: wishlists.title,
            updatedAt: wishlists.updatedAt,
          })
          .from(wishlists)
          .where(
            and(eq(wishlists.participantId, ctx.participantId), eq(wishlists.groupId, ctx.groupId)),
          )
          .for('update');

        const wishlist = wishlistRows[0];
        if (!wishlist) {
          return { status: 'item_not_found' };
        }

        const updatePayload: {
          title?: string;
          url?: string | null;
          priceMinor?: number | null;
          notes?: string | null;
        } = {};
        if (title !== undefined) {
          updatePayload.title = title;
        }
        if (url !== undefined) {
          updatePayload.url = url;
        }
        if (priceMinor !== undefined) {
          updatePayload.priceMinor = priceMinor;
        }
        if (notes !== undefined) {
          updatePayload.notes = notes;
        }

        const updatedItemRows = await tx
          .update(wishlistItems)
          .set(updatePayload)
          .where(and(eq(wishlistItems.id, itemId), eq(wishlistItems.wishlistId, wishlist.id)))
          .returning({
            id: wishlistItems.id,
            title: wishlistItems.title,
            url: wishlistItems.url,
            priceMinor: wishlistItems.priceMinor,
            notes: wishlistItems.notes,
            sortOrder: wishlistItems.sortOrder,
            createdAt: wishlistItems.createdAt,
          });

        const updatedItem = updatedItemRows[0];
        if (!updatedItem) {
          return { status: 'item_not_found' };
        }

        const updatedWishlistRows = await tx
          .update(wishlists)
          .set({ updatedAt: now })
          .where(eq(wishlists.id, wishlist.id))
          .returning({
            id: wishlists.id,
            title: wishlists.title,
            updatedAt: wishlists.updatedAt,
          });

        const updatedWishlist = updatedWishlistRows[0] ?? { ...wishlist, updatedAt: now };
        const projection = await loadOwnerWishlistProjection(tx, updatedWishlist);

        return {
          status: 'ok',
          wishlist: projection,
          item: mapOwnerItem(updatedItem),
        };
      });
    },

    async deleteWishlistItem({ tokenHash, itemId, now }): Promise<DeleteWishlistItemStoreResult> {
      return db.transaction(async (tx) => {
        const ctx = await resolveParticipantByTokenHash(tx, tokenHash);
        if (!ctx) {
          return { status: 'invalid_token' };
        }

        const lockedGroup = await lockGroupForUpdate(tx, ctx.groupId);
        if (!lockedGroup) {
          return { status: 'invalid_token' };
        }

        if (lockedGroup.status === 'archived') {
          return { status: 'group_not_editable' };
        }

        const wishlistRows = await tx
          .select({
            id: wishlists.id,
            title: wishlists.title,
            updatedAt: wishlists.updatedAt,
          })
          .from(wishlists)
          .where(
            and(eq(wishlists.participantId, ctx.participantId), eq(wishlists.groupId, ctx.groupId)),
          )
          .for('update');

        const wishlist = wishlistRows[0];
        if (!wishlist) {
          return { status: 'item_not_found' };
        }

        const deletedRows = await tx
          .delete(wishlistItems)
          .where(and(eq(wishlistItems.id, itemId), eq(wishlistItems.wishlistId, wishlist.id)))
          .returning({ id: wishlistItems.id });

        if (!deletedRows[0]) {
          return { status: 'item_not_found' };
        }

        const updatedWishlistRows = await tx
          .update(wishlists)
          .set({ updatedAt: now })
          .where(eq(wishlists.id, wishlist.id))
          .returning({
            id: wishlists.id,
            title: wishlists.title,
            updatedAt: wishlists.updatedAt,
          });

        const updatedWishlist = updatedWishlistRows[0] ?? { ...wishlist, updatedAt: now };
        const projection = await loadOwnerWishlistProjection(tx, updatedWishlist);

        return { status: 'ok', wishlist: projection };
      });
    },

    async getRecipientWishlist({
      tokenHash,
      recipientParticipantId,
      now,
    }): Promise<GetRecipientWishlistStoreResult> {
      return db.transaction(async (tx) => {
        const ctx = await resolveParticipantByTokenHash(tx, tokenHash);
        if (!ctx) {
          return { status: 'invalid_token' };
        }

        const lockedGroup = await lockGroupForUpdate(tx, ctx.groupId);
        if (!lockedGroup) {
          return { status: 'invalid_token' };
        }

        if (ctx.inviteStatus === 'pending') {
          return { status: 'invitation_not_accepted' };
        }

        if (lockedGroup.type === 'draw') {
          const isDrawnOrArchivedAfterDraw =
            lockedGroup.status === 'drawn' ||
            (lockedGroup.status === 'archived' && lockedGroup.drawRound >= 1);

          if (!isDrawnOrArchivedAfterDraw || lockedGroup.drawRound < 1) {
            return { status: 'group_not_drawn' };
          }

          if (!ctx.participatesInDraw) {
            return { status: 'participant_not_in_draw' };
          }

          const assignmentRows = await tx
            .select({
              receiverId: assignments.receiverId,
              receiverName: participants.name,
            })
            .from(assignments)
            .innerJoin(participants, eq(assignments.receiverId, participants.id))
            .where(
              and(
                eq(assignments.groupId, ctx.groupId),
                eq(assignments.giverId, ctx.participantId),
                eq(assignments.drawRound, lockedGroup.drawRound),
              ),
            )
            .limit(1);

          const assignment = assignmentRows[0];
          if (!assignment) {
            return { status: 'assignment_not_found' };
          }

          if (recipientParticipantId && recipientParticipantId !== assignment.receiverId) {
            return { status: 'forbidden_recipient' };
          }

          const wishlist = await loadGiverWishlistProjectionInTx(
            tx,
            {
              groupId: ctx.groupId,
              participantId: assignment.receiverId,
              participantName: assignment.receiverName,
              callerParticipantId: ctx.participantId,
            },
            now,
          );

          return { status: 'ok', wishlist };
        }

        if (!recipientParticipantId) {
          return { status: 'recipient_required' };
        }

        if (recipientParticipantId === ctx.participantId) {
          return { status: 'forbidden_recipient' };
        }

        const targetRows = await tx
          .select({
            id: participants.id,
            name: participants.name,
          })
          .from(participants)
          .where(
            and(eq(participants.id, recipientParticipantId), eq(participants.groupId, ctx.groupId)),
          )
          .limit(1);

        const target = targetRows[0];
        if (!target) {
          return { status: 'forbidden_recipient' };
        }

        const wishlist = await loadGiverWishlistProjectionInTx(
          tx,
          {
            groupId: ctx.groupId,
            participantId: target.id,
            participantName: target.name,
            callerParticipantId: ctx.participantId,
          },
          now,
        );

        return { status: 'ok', wishlist };
      });
    },

    async listWishlistPeers({ tokenHash }): Promise<ListWishlistPeersStoreResult> {
      return db.transaction(async (tx) => {
        const ctx = await resolveParticipantByTokenHash(tx, tokenHash);
        if (!ctx) {
          return { status: 'invalid_token' };
        }

        if (ctx.inviteStatus === 'pending') {
          return { status: 'invitation_not_accepted' };
        }

        if (ctx.groupType !== 'wishlist_only') {
          return { status: 'unsupported_group_mode' };
        }

        const rows = await tx
          .select({
            id: participants.id,
            name: participants.name,
          })
          .from(participants)
          .where(and(eq(participants.groupId, ctx.groupId), ne(participants.id, ctx.participantId)))
          .orderBy(asc(participants.name), asc(participants.id));

        return {
          status: 'ok',
          peers: rows.map((row) => ({
            id: row.id,
            name: row.name,
          })),
        };
      });
    },
  };
}
