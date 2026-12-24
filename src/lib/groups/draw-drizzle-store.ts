import { and, asc, eq, inArray } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import {
  assignments,
  exclusions,
  giftReservations,
  groups,
  participants,
  wishlistItems,
  wishlists,
} from '@/lib/db/schema';
import { generateAssignments } from '@/lib/matching/draw';
import { checkFeasibility } from '@/lib/matching/feasibility';
import type { Assignment } from '@/lib/matching/types';
import type { GroupDrawOutcome, GroupDrawStore, GroupRedrawOutcome } from './draw-types';

/**
 * Defensive post-condition before persistence. The matching engine already
 * verifies its output; these generic errors intentionally contain no participant
 * or assignment identifiers.
 */
function assertCompleteAssignments(
  participantIds: readonly string[],
  generated: readonly Assignment[],
): void {
  if (generated.length !== participantIds.length) {
    throw new Error('Generated assignments are incomplete.');
  }
  const expected = new Set(participantIds);
  if (expected.size !== participantIds.length) {
    throw new Error('Active participant set is not unique.');
  }
  const givers = new Set<string>();
  const receivers = new Set<string>();
  for (const assignment of generated) {
    const giverId = assignment.giverId.toLowerCase();
    const receiverId = assignment.receiverId.toLowerCase();
    if (
      !expected.has(giverId) ||
      !expected.has(receiverId) ||
      giverId === receiverId ||
      givers.has(giverId) ||
      receivers.has(receiverId)
    ) {
      throw new Error('Generated assignments failed validation.');
    }
    givers.add(giverId);
    receivers.add(receiverId);
  }
  if (givers.size !== expected.size || receivers.size !== expected.size) {
    throw new Error('Generated assignments are incomplete.');
  }
}

export function createDrizzleGroupDrawStore(db = getDb()): GroupDrawStore {
  return {
    async drawGroup(groupId, organiserUserId): Promise<GroupDrawOutcome> {
      return db.transaction(async (tx) => {
        // Serialize draw, redraw, roster, opt-out, exclusion, metadata, and
        // archive operations on the same owned group row.
        const groupRows = await tx
          .select({
            id: groups.id,
            type: groups.type,
            status: groups.status,
            drawRound: groups.drawRound,
          })
          .from(groups)
          .where(and(eq(groups.id, groupId), eq(groups.organiserUserId, organiserUserId)))
          .limit(1)
          .for('update');
        const group = groupRows[0];
        if (!group) return { status: 'group_not_found' as const };
        if (group.type !== 'draw') return { status: 'group_invalid_settings' as const };
        if (group.status === 'drawn') return { status: 'group_already_drawn' as const };
        if (group.status !== 'draft' && group.status !== 'open') {
          return { status: 'group_not_editable' as const };
        }

        const activeRows = await tx
          .select({ id: participants.id })
          .from(participants)
          .where(and(eq(participants.groupId, groupId), eq(participants.participatesInDraw, true)))
          .orderBy(asc(participants.createdAt), asc(participants.id));
        const activeIds = activeRows.map((row) => row.id.toLowerCase());
        const activeSet = new Set(activeIds);

        const exclusionRows = await tx
          .select({
            giverId: exclusions.giverId,
            excludedReceiverId: exclusions.excludedReceiverId,
          })
          .from(exclusions)
          .where(eq(exclusions.groupId, groupId))
          .orderBy(asc(exclusions.giverId), asc(exclusions.excludedReceiverId));
        const matchingExclusions = exclusionRows
          .map((row) => ({
            giverId: row.giverId.toLowerCase(),
            excludedId: row.excludedReceiverId.toLowerCase(),
          }))
          .filter((row) => activeSet.has(row.giverId) && activeSet.has(row.excludedId))
          .map((row) => ({ ...row, direction: 'one_way' as const }));

        const matchingInput = {
          participantIds: activeIds,
          exclusions: matchingExclusions,
        };
        const feasibility = checkFeasibility(matchingInput);
        if (!feasibility.feasible) {
          return { status: 'infeasible' as const, result: feasibility };
        }

        const drawResult = generateAssignments(matchingInput);
        assertCompleteAssignments(activeIds, drawResult.assignments);

        await tx.insert(assignments).values(
          drawResult.assignments.map((assignment) => ({
            groupId,
            giverId: assignment.giverId.toLowerCase(),
            receiverId: assignment.receiverId.toLowerCase(),
            drawRound: 1,
          })),
        );

        const now = new Date();
        await tx
          .update(groups)
          .set({
            status: 'drawn',
            drawnAt: now,
            drawRound: 1,
            updatedAt: now,
          })
          .where(and(eq(groups.id, groupId), eq(groups.organiserUserId, organiserUserId)));

        return { status: 'drawn' as const, drawnAt: now, count: activeIds.length };
      });
    },

    async redrawGroup(groupId, organiserUserId): Promise<GroupRedrawOutcome> {
      return db.transaction(async (tx) => {
        const groupRows = await tx
          .select({
            id: groups.id,
            type: groups.type,
            status: groups.status,
            drawRound: groups.drawRound,
          })
          .from(groups)
          .where(and(eq(groups.id, groupId), eq(groups.organiserUserId, organiserUserId)))
          .limit(1)
          .for('update');
        const group = groupRows[0];
        if (!group) return { status: 'group_not_found' as const };
        if (group.type !== 'draw') return { status: 'group_invalid_settings' as const };
        if (group.status === 'archived') return { status: 'group_not_editable' as const };
        if (group.status !== 'drawn') return { status: 'group_not_drawn' as const };

        const activeRows = await tx
          .select({ id: participants.id })
          .from(participants)
          .where(and(eq(participants.groupId, groupId), eq(participants.participatesInDraw, true)))
          .orderBy(asc(participants.createdAt), asc(participants.id));
        const activeIds = activeRows.map((row) => row.id.toLowerCase());
        const activeSet = new Set(activeIds);

        const exclusionRows = await tx
          .select({
            giverId: exclusions.giverId,
            excludedReceiverId: exclusions.excludedReceiverId,
          })
          .from(exclusions)
          .where(eq(exclusions.groupId, groupId))
          .orderBy(asc(exclusions.giverId), asc(exclusions.excludedReceiverId));
        const matchingExclusions = exclusionRows
          .map((row) => ({
            giverId: row.giverId.toLowerCase(),
            excludedId: row.excludedReceiverId.toLowerCase(),
          }))
          .filter((row) => activeSet.has(row.giverId) && activeSet.has(row.excludedId))
          .map((row) => ({ ...row, direction: 'one_way' as const }));

        const matchingInput = {
          participantIds: activeIds,
          exclusions: matchingExclusions,
        };
        const feasibility = checkFeasibility(matchingInput);
        if (!feasibility.feasible) {
          return { status: 'infeasible' as const, result: feasibility };
        }

        const drawResult = generateAssignments(matchingInput);
        assertCompleteAssignments(activeIds, drawResult.assignments);
        const nextRound = group.drawRound + 1;

        await tx.delete(assignments).where(eq(assignments.groupId, groupId));
        const groupWishlistItemIds = tx
          .select({ id: wishlistItems.id })
          .from(wishlistItems)
          .innerJoin(wishlists, eq(wishlistItems.wishlistId, wishlists.id))
          .where(eq(wishlists.groupId, groupId));
        await tx
          .delete(giftReservations)
          .where(inArray(giftReservations.itemId, groupWishlistItemIds));
        await tx.insert(assignments).values(
          drawResult.assignments.map((assignment) => ({
            groupId,
            giverId: assignment.giverId.toLowerCase(),
            receiverId: assignment.receiverId.toLowerCase(),
            drawRound: nextRound,
          })),
        );

        const now = new Date();
        await tx
          .update(groups)
          .set({
            status: 'drawn',
            drawnAt: now,
            drawRound: nextRound,
            updatedAt: now,
          })
          .where(and(eq(groups.id, groupId), eq(groups.organiserUserId, organiserUserId)));
        await tx
          .update(participants)
          .set({ revealedAt: null })
          .where(eq(participants.groupId, groupId));

        return { status: 'drawn' as const, drawRound: nextRound };
      });
    },
  };
}
