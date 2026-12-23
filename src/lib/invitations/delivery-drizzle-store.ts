import { and, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { groups, inviteDeliveries, participants } from '@/lib/db/schema';
import type {
  InviteDeliveryRecordInput,
  InviteDeliveryStore,
  PrepareInviteDeliveryOutcome,
} from './delivery-types';

function normalizeStoredEmail(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function createDrizzleInviteDeliveryStore(db = getDb()): InviteDeliveryStore {
  return {
    async rotateTokenForDelivery(
      groupId,
      organiserUserId,
      participantId,
      inviteTokenHash,
    ): Promise<PrepareInviteDeliveryOutcome> {
      const canonicalGroupId = groupId.toLowerCase();
      const canonicalParticipantId = participantId.toLowerCase();
      return db.transaction(async (tx) => {
        // Serialize with roster/token mutations on the owned group row.
        const groupRows = await tx
          .select({
            id: groups.id,
            status: groups.status,
            type: groups.type,
            title: groups.title,
            occasion: groups.occasion,
            eventDate: groups.eventDate,
          })
          .from(groups)
          .where(
            and(
              eq(groups.id, canonicalGroupId),
              eq(groups.organiserUserId, organiserUserId),
            ),
          )
          .limit(1)
          .for('update');
        const group = groupRows[0];
        if (!group) return { status: 'group_not_found' as const };
        if (group.status === 'archived') return { status: 'group_not_editable' as const };

        const participantRows = await tx
          .select({
            id: participants.id,
            name: participants.name,
            email: participants.email,
          })
          .from(participants)
          .where(
            and(
              eq(participants.groupId, canonicalGroupId),
              eq(participants.id, canonicalParticipantId),
            ),
          )
          .limit(1);
        const participant = participantRows[0];
        if (!participant) return { status: 'participant_not_found' as const };

        const email = normalizeStoredEmail(participant.email);
        if (!email) return { status: 'participant_no_email' as const };

        // Only rotate after all preconditions pass. If this transaction
        // commits, the previous invitation link is immediately invalid.
        const updated = await tx
          .update(participants)
          .set({ inviteTokenHash })
          .where(
            and(
              eq(participants.groupId, canonicalGroupId),
              eq(participants.id, canonicalParticipantId),
            ),
          )
          .returning({ id: participants.id });
        if (!updated[0]) return { status: 'participant_not_found' as const };

        return {
          status: 'ready' as const,
          target: {
            groupId: group.id,
            groupTitle: group.title,
            groupOccasion: group.occasion,
            groupEventDate: group.eventDate,
            groupType: group.type,
            groupStatus: group.status,
            participantId: participant.id,
            participantName: participant.name,
            participantEmail: email,
          },
        };
      });
    },

    async recordDelivery(record: InviteDeliveryRecordInput): Promise<void> {
      await db.insert(inviteDeliveries).values({
        groupId: record.groupId,
        participantId: record.participantId,
        status: record.status,
        provider: record.provider.slice(0, 32),
        providerMessageId:
          record.providerMessageId === null ? null : record.providerMessageId.slice(0, 200),
        errorCode: record.errorCode === null ? null : record.errorCode.slice(0, 64),
      });
    },
  };
}
