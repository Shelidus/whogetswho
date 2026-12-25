import { randomInt } from 'node:crypto';
import { and, eq, ne } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { getDb } from '@/lib/db';
import { assignments, groups, participants } from '@/lib/db/schema';
import { loadGiverWishlistProjectionInTx } from '@/lib/wishlists/drizzle-store';
import type { RevealOutcome, RevealStore } from './reveal-types';

const recipientParticipants = alias(participants, 'recipient_participants');

export function createDrizzleRevealStore(db = getDb()): RevealStore {
  return {
    async revealAssignmentByTokenHash(tokenHash): Promise<RevealOutcome> {
      return db.transaction(async (tx) => {
        // Step 1: Locate participant & groupId by token hash.
        const initialRows = await tx
          .select({
            participantId: participants.id,
            groupId: participants.groupId,
          })
          .from(participants)
          .where(eq(participants.inviteTokenHash, tokenHash))
          .limit(1);
        const initial = initialRows[0];
        if (!initial) return { status: 'not_found' as const };

        // Step 2: Lock the owning group row FOR UPDATE first, matching the
        // exact lock order of drawGroup / redrawGroup / rotateTokenForDelivery
        // so concurrent redraws and reveals serialize without deadlocks.
        const groupRows = await tx
          .select({
            id: groups.id,
            type: groups.type,
            status: groups.status,
            drawRound: groups.drawRound,
          })
          .from(groups)
          .where(eq(groups.id, initial.groupId))
          .limit(1)
          .for('update');
        const group = groupRows[0];
        if (!group) return { status: 'not_found' as const };

        // Step 3: Re-read the participant row by (id, inviteTokenHash) under
        // the group lock so a concurrent token rotation or redraw reset is seen.
        const participantRows = await tx
          .select({
            id: participants.id,
            inviteStatus: participants.inviteStatus,
            participatesInDraw: participants.participatesInDraw,
            revealedAt: participants.revealedAt,
          })
          .from(participants)
          .where(
            and(
              eq(participants.id, initial.participantId),
              eq(participants.inviteTokenHash, tokenHash),
            ),
          )
          .limit(1);
        const participant = participantRows[0];
        if (!participant) return { status: 'not_found' as const };

        if (group.type !== 'draw') return { status: 'group_invalid_settings' as const };
        if (group.status === 'archived') return { status: 'group_not_editable' as const };
        if (group.status !== 'drawn') return { status: 'group_not_drawn' as const };
        if (participant.inviteStatus === 'pending') {
          return { status: 'invitation_not_accepted' as const };
        }
        if (!participant.participatesInDraw) {
          return { status: 'participant_not_in_draw' as const };
        }

        // Step 4: Fetch strictly ONE assignment matching (groupId, giverId, current drawRound).
        const assignmentRows = await tx
          .select({
            recipientId: recipientParticipants.id,
            recipientName: recipientParticipants.name,
          })
          .from(assignments)
          .innerJoin(recipientParticipants, eq(assignments.receiverId, recipientParticipants.id))
          .where(
            and(
              eq(assignments.groupId, group.id),
              eq(assignments.giverId, participant.id),
              eq(assignments.drawRound, group.drawRound),
            ),
          )
          .limit(2);

        if (assignmentRows.length !== 1) {
          return { status: 'assignment_not_found' as const };
        }
        const recipient = assignmentRows[0]!;

        // Step 5: Idempotently record opened_reveal and preserve original revealedAt.
        const effectiveRevealedAt = participant.revealedAt ?? new Date();
        if (participant.inviteStatus !== 'opened_reveal' || participant.revealedAt === null) {
          await tx
            .update(participants)
            .set({
              inviteStatus: 'opened_reveal',
              revealedAt: effectiveRevealedAt,
            })
            .where(eq(participants.id, participant.id));
        }

        const isoRevealedAt = effectiveRevealedAt.toISOString();
        const peerNameRows = await tx
          .select({ name: participants.name })
          .from(participants)
          .where(
            and(
              eq(participants.groupId, group.id),
              eq(participants.participatesInDraw, true),
              ne(participants.id, participant.id),
            ),
          );
        const reelNames = peerNameRows.map((row) => row.name);
        for (let i = reelNames.length - 1; i > 0; i -= 1) {
          const j = randomInt(0, i + 1);
          const tmp = reelNames[i]!;
          reelNames[i] = reelNames[j]!;
          reelNames[j] = tmp;
        }

        const wishlist = await loadGiverWishlistProjectionInTx(
          tx,
          {
            groupId: group.id,
            participantId: recipient.recipientId,
            participantName: recipient.recipientName,
            callerParticipantId: participant.id,
          },
          effectiveRevealedAt,
        );

        return {
          status: 'revealed' as const,
          data: {
            revealedAt: isoRevealedAt,
            recipient: {
              id: recipient.recipientId,
              name: recipient.recipientName,
              wishlist,
            },
            reelNames,
          },
        };
      });
    },
  };
}
