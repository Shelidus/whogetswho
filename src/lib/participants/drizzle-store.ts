import { and, asc, eq, or } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { assignments, exclusions, groups, participants } from '@/lib/db/schema';
import { getParticipantNameKey, MAX_GROUP_SIZE } from '@/lib/validation/schemas';
import type {
  ParticipantCreateData,
  ParticipantInviteStatus,
  ParticipantListOutcome,
  ParticipantRecord,
  ParticipantStore,
  ParticipantUpdateData,
} from './types';

interface ParticipantRow {
  id: string;
  name: string;
  email: string | null;
  participatesInDraw: boolean;
  isOrganiser: boolean;
  inviteStatus: ParticipantInviteStatus;
  createdAt: Date;
}

const participantColumns = {
  id: participants.id,
  name: participants.name,
  email: participants.email,
  participatesInDraw: participants.participatesInDraw,
  isOrganiser: participants.isOrganiser,
  inviteStatus: participants.inviteStatus,
  createdAt: participants.createdAt,
};

function toParticipantRecord(row: ParticipantRow): ParticipantRecord {
  return {
    id: row.id,
    name: row.name,
    hasEmail: row.email !== null,
    participatesInDraw: row.participatesInDraw,
    isOrganiser: row.isOrganiser,
    inviteStatus: row.inviteStatus,
    createdAt: row.createdAt,
  };
}

function canEditRoster(status: string): boolean {
  return status === 'draft' || status === 'open';
}

export function createDrizzleParticipantStore(db = getDb()): ParticipantStore {
  return {
    async listParticipants(groupId, organiserUserId): Promise<ParticipantListOutcome> {
      const ownedRows = await db
        .select({ id: groups.id })
        .from(groups)
        .where(and(eq(groups.id, groupId), eq(groups.organiserUserId, organiserUserId)))
        .limit(1);
      if (!ownedRows[0]) return { status: 'group_not_found' };

      const rows = await db
        .select(participantColumns)
        .from(participants)
        .where(eq(participants.groupId, groupId))
        .orderBy(asc(participants.createdAt), asc(participants.id));
      return { status: 'listed', participants: rows.map(toParticipantRecord) };
    },

    async createParticipant(groupId, organiserUserId, data: ParticipantCreateData) {
      return db.transaction(async (tx) => {
        // Lock the group row so concurrent roster edits serialize on status,
        // the 500-participant cap, and duplicate-name checks.
        const groupRows = await tx
          .select({ status: groups.status })
          .from(groups)
          .where(and(eq(groups.id, groupId), eq(groups.organiserUserId, organiserUserId)))
          .limit(1)
          .for('update');
        const group = groupRows[0];
        if (!group) return { status: 'group_not_found' as const };
        if (!canEditRoster(group.status)) return { status: 'group_not_editable' as const };

        const existing = await tx
          .select({ name: participants.name })
          .from(participants)
          .where(eq(participants.groupId, groupId));
        if (existing.length >= MAX_GROUP_SIZE) return { status: 'limit_reached' as const };

        const nameKey = getParticipantNameKey(data.name);
        if (existing.some((row) => getParticipantNameKey(row.name) === nameKey)) {
          return { status: 'duplicate_name' as const };
        }

        const inserted = await tx
          .insert(participants)
          .values({
            groupId,
            name: data.name,
            email: data.email,
            participatesInDraw: data.participatesInDraw,
            isOrganiser: false,
            inviteTokenHash: data.inviteTokenHash,
          })
          .returning(participantColumns);
        const row = inserted[0];
        if (!row) throw new Error('Participant insert returned no row.');
        return { status: 'created' as const, participant: toParticipantRecord(row) };
      });
    },

    async updateParticipant(groupId, organiserUserId, participantId, data: ParticipantUpdateData) {
      // Path parameters may arrive with uppercase hex; normalize so comparisons
      // against canonical PostgreSQL UUID output treat both forms identically.
      const canonicalParticipantId = participantId.toLowerCase();
      return db.transaction(async (tx) => {
        const groupRows = await tx
          .select({ status: groups.status })
          .from(groups)
          .where(and(eq(groups.id, groupId), eq(groups.organiserUserId, organiserUserId)))
          .limit(1)
          .for('update');
        const group = groupRows[0];
        if (!group) return { status: 'group_not_found' as const };
        if (!canEditRoster(group.status)) return { status: 'group_not_editable' as const };

        const currentRows = await tx
          .select({ id: participants.id, participatesInDraw: participants.participatesInDraw })
          .from(participants)
          .where(
            and(eq(participants.groupId, groupId), eq(participants.id, canonicalParticipantId)),
          )
          .limit(1);
        const current = currentRows[0];
        if (!current) return { status: 'participant_not_found' as const };

        if (data.name !== undefined) {
          const siblings = await tx
            .select({ id: participants.id, name: participants.name })
            .from(participants)
            .where(eq(participants.groupId, groupId));
          const nameKey = getParticipantNameKey(data.name);
          const duplicate = siblings.some(
            (row) =>
              row.id.toLowerCase() !== canonicalParticipantId &&
              getParticipantNameKey(row.name) === nameKey,
          );
          if (duplicate) return { status: 'duplicate_name' as const };
        }

        const values = {
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.email !== undefined ? { email: data.email } : {}),
          ...(data.participatesInDraw !== undefined
            ? { participatesInDraw: data.participatesInDraw }
            : {}),
        };
        const updated = await tx
          .update(participants)
          .set(values)
          .where(
            and(eq(participants.groupId, groupId), eq(participants.id, canonicalParticipantId)),
          )
          .returning(participantColumns);
        const row = updated[0];
        if (!row) return { status: 'participant_not_found' as const };

        if (current.participatesInDraw && data.participatesInDraw === false) {
          await tx
            .delete(exclusions)
            .where(
              and(
                eq(exclusions.groupId, groupId),
                or(
                  eq(exclusions.giverId, canonicalParticipantId),
                  eq(exclusions.excludedReceiverId, canonicalParticipantId),
                ),
              ),
            );
        }

        return { status: 'updated' as const, participant: toParticipantRecord(row) };
      });
    },

    async deleteParticipant(groupId, organiserUserId, participantId) {
      return db.transaction(async (tx) => {
        const groupRows = await tx
          .select({ status: groups.status })
          .from(groups)
          .where(and(eq(groups.id, groupId), eq(groups.organiserUserId, organiserUserId)))
          .limit(1)
          .for('update');
        const group = groupRows[0];
        if (!group) return { status: 'group_not_found' as const };
        if (!canEditRoster(group.status)) return { status: 'group_not_editable' as const };

        const currentRows = await tx
          .select({ id: participants.id, isOrganiser: participants.isOrganiser })
          .from(participants)
          .where(and(eq(participants.groupId, groupId), eq(participants.id, participantId)))
          .limit(1);
        const current = currentRows[0];
        if (!current) return { status: 'participant_not_found' as const };
        if (current.isOrganiser) return { status: 'organiser_protected' as const };

        // Defensive check for stray assignment rows in an inconsistent
        // pre-draw group: deletion must never silently cascade draw history.
        const assignedRows = await tx
          .select({ id: assignments.id })
          .from(assignments)
          .where(
            and(
              eq(assignments.groupId, groupId),
              or(eq(assignments.giverId, participantId), eq(assignments.receiverId, participantId)),
            ),
          )
          .limit(1);
        if (assignedRows[0]) return { status: 'has_assignments' as const };

        await tx
          .delete(participants)
          .where(and(eq(participants.groupId, groupId), eq(participants.id, participantId)));
        return { status: 'deleted' as const };
      });
    },

    async rotateParticipantToken(groupId, organiserUserId, participantId, inviteTokenHash) {
      return db.transaction(async (tx) => {
        const groupRows = await tx
          .select({ status: groups.status })
          .from(groups)
          .where(and(eq(groups.id, groupId), eq(groups.organiserUserId, organiserUserId)))
          .limit(1)
          .for('update');
        const group = groupRows[0];
        if (!group) return { status: 'group_not_found' as const };
        // Rotation is a credential lifecycle operation and remains useful after
        // a draw, but archived groups are read-only.
        if (group.status === 'archived') return { status: 'group_not_editable' as const };

        const updated = await tx
          .update(participants)
          .set({ inviteTokenHash })
          .where(and(eq(participants.groupId, groupId), eq(participants.id, participantId)))
          .returning({ id: participants.id });
        if (!updated[0]) return { status: 'participant_not_found' as const };
        return { status: 'rotated' as const };
      });
    },
  };
}
