import { getDb } from '@/lib/db';
import { exclusions, groups, participants } from '@/lib/db/schema';
import type {
  CompletedGroupParticipantRecord,
  GroupCompletionInviteStatus,
  GroupCompletionParticipantInput,
  GroupCompletionStore,
  GroupCompletionStoreResult,
} from './completion-types';
import type { GroupRecord } from './types';

const INSERT_CHUNK_SIZE = 1000;

interface ParticipantInsertRow {
  id: string;
  name: string;
  participatesInDraw: boolean;
  isOrganiser: boolean;
  inviteStatus: GroupCompletionInviteStatus;
  createdAt: Date;
}

const completedParticipantColumns = {
  id: participants.id,
  name: participants.name,
  participatesInDraw: participants.participatesInDraw,
  isOrganiser: participants.isOrganiser,
  inviteStatus: participants.inviteStatus,
  createdAt: participants.createdAt,
};

function toGroupRecord(row: typeof groups.$inferSelect): GroupRecord {
  return {
    id: row.id,
    organiserUserId: row.organiserUserId,
    type: row.type,
    status: row.status,
    title: row.title,
    occasion: row.occasion,
    eventDate: row.eventDate,
    budgetMinor: row.budgetMinor,
    currency: row.currency,
    message: row.message,
    excludeMode: row.excludeMode,
    drawnAt: row.drawnAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toParticipantInsertValues(groupId: string, participant: GroupCompletionParticipantInput) {
  return {
    id: participant.id,
    groupId,
    userId: participant.userId,
    name: participant.name,
    email: participant.email,
    participatesInDraw: participant.participatesInDraw,
    isOrganiser: participant.isOrganiser,
    inviteTokenHash: participant.inviteTokenHash,
  };
}

export function createDrizzleGroupCompletionStore(db = getDb()): GroupCompletionStore {
  return {
    async completeGroup(organiserUserId, data): Promise<GroupCompletionStoreResult> {
      // One transaction covers the group, every participant, and all manual
      // exclusion rows so a partial completion can never persist.
      return db.transaction(async (tx) => {
        const insertedGroupRows = await tx
          .insert(groups)
          .values({
            organiserUserId,
            type: data.type,
            status: 'open',
            title: data.title,
            occasion: data.occasion,
            eventDate: data.eventDate,
            budgetMinor: data.budgetMinor,
            currency: data.currency,
            message: data.message,
            excludeMode: data.excludeMode,
          })
          .returning();
        const groupRow = insertedGroupRows[0];
        if (!groupRow) throw new Error('Group insert returned no row.');

        const organiser = data.participants.find((participant) => participant.isOrganiser);
        if (!organiser) throw new Error('Completion requires an organiser participant.');
        const otherParticipants = data.participants.filter(
          (participant) => !participant.isOrganiser,
        );

        const organiserRows = await tx
          .insert(participants)
          .values(toParticipantInsertValues(groupRow.id, organiser))
          .returning(completedParticipantColumns);
        const organiserRow = organiserRows[0];
        if (!organiserRow) throw new Error('Organiser participant insert returned no row.');

        let otherRows: ParticipantInsertRow[] = [];
        if (otherParticipants.length > 0) {
          otherRows = await tx
            .insert(participants)
            .values(
              otherParticipants.map((participant) =>
                toParticipantInsertValues(groupRow.id, participant),
              ),
            )
            .returning(completedParticipantColumns);
          if (otherRows.length !== otherParticipants.length) {
            throw new Error('Participant insert returned an unexpected row count.');
          }
        }

        for (let index = 0; index < data.exclusions.length; index += INSERT_CHUNK_SIZE) {
          const chunk = data.exclusions.slice(index, index + INSERT_CHUNK_SIZE);
          await tx.insert(exclusions).values(
            chunk.map((row) => ({
              groupId: groupRow.id,
              giverId: row.giverId,
              excludedReceiverId: row.excludedReceiverId,
              source: 'manual' as const,
            })),
          );
        }

        const rowsById = new Map<string, ParticipantInsertRow>(
          [organiserRow, ...otherRows].map((row) => [row.id.toLowerCase(), row]),
        );
        const completedParticipants: CompletedGroupParticipantRecord[] = data.participants.map(
          (participant) => {
            const row = rowsById.get(participant.id.toLowerCase());
            if (!row) throw new Error('Participant insert returned no row.');
            return {
              id: row.id,
              clientId: participant.clientId,
              name: row.name,
              participatesInDraw: row.participatesInDraw,
              isOrganiser: row.isOrganiser,
              inviteStatus: row.inviteStatus,
              createdAt: row.createdAt,
            };
          },
        );

        return {
          group: toGroupRecord(groupRow),
          participants: completedParticipants,
        };
      });
    },
  };
}
