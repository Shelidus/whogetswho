import { and, count, desc, eq, inArray } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { groups, participants } from '@/lib/db/schema';
import type {
  GroupCreateData,
  GroupListItem,
  GroupParticipantRecord,
  GroupRecord,
  GroupStore,
  GroupUpdateData,
} from './types';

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

export function createDrizzleGroupStore(db = getDb()): GroupStore {
  return {
    async createGroup(organiserUserId: string, data: GroupCreateData) {
      return db.transaction(async (tx) => {
        const inserted = await tx
          .insert(groups)
          .values({ organiserUserId, ...data, status: 'open' })
          .returning();
        const row = inserted[0];
        if (!row) throw new Error('Group insert returned no row.');
        return toGroupRecord(row);
      });
    },

    async listOwnedGroups(organiserUserId, { limit, offset }) {
      const [totalRows, rows] = await Promise.all([
        db.select({ total: count() }).from(groups).where(eq(groups.organiserUserId, organiserUserId)),
        db
          .select({ group: groups, participantCount: count(participants.id) })
          .from(groups)
          .leftJoin(participants, eq(participants.groupId, groups.id))
          .where(eq(groups.organiserUserId, organiserUserId))
          .groupBy(groups.id)
          .orderBy(desc(groups.createdAt), desc(groups.id))
          .limit(limit)
          .offset(offset),
      ]);
      const items: GroupListItem[] = rows.map(({ group, participantCount }) => ({
        ...toGroupRecord(group),
        participantCount,
      }));
      return { items, total: totalRows[0]?.total ?? 0 };
    },

    async findOwnedGroup(groupId, organiserUserId) {
      const rows = await db
        .select()
        .from(groups)
        .where(and(eq(groups.id, groupId), eq(groups.organiserUserId, organiserUserId)))
        .limit(1);
      return rows[0] ? toGroupRecord(rows[0]) : null;
    },

    async listGroupParticipants(groupId) {
      const rows = await db
        .select({
          id: participants.id,
          name: participants.name,
          participatesInDraw: participants.participatesInDraw,
          isOrganiser: participants.isOrganiser,
          inviteStatus: participants.inviteStatus,
          createdAt: participants.createdAt,
        })
        .from(participants)
        .where(eq(participants.groupId, groupId))
        .orderBy(participants.createdAt, participants.id);
      return rows satisfies GroupParticipantRecord[];
    },

    async updateOwnedEditableGroup(groupId, organiserUserId, data: GroupUpdateData) {
      const values = {
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.occasion !== undefined ? { occasion: data.occasion } : {}),
        ...(data.eventDate !== undefined ? { eventDate: data.eventDate } : {}),
        ...(data.budgetMinor !== undefined ? { budgetMinor: data.budgetMinor } : {}),
        ...(data.currency !== undefined ? { currency: data.currency } : {}),
        ...(data.message !== undefined ? { message: data.message } : {}),
        ...(data.excludeMode !== undefined ? { excludeMode: data.excludeMode } : {}),
        updatedAt: new Date(),
      };
      const rows = await db
        .update(groups)
        .set(values)
        .where(
          and(
            eq(groups.id, groupId),
            eq(groups.organiserUserId, organiserUserId),
            inArray(groups.status, ['draft', 'open']),
          ),
        )
        .returning();
      return rows[0] ? toGroupRecord(rows[0]) : null;
    },

    async archiveOwnedGroup(groupId, organiserUserId) {
      const rows = await db
        .update(groups)
        .set({ status: 'archived', updatedAt: new Date() })
        .where(
          and(
            eq(groups.id, groupId),
            eq(groups.organiserUserId, organiserUserId),
            inArray(groups.status, ['draft', 'open', 'drawn']),
          ),
        )
        .returning({ id: groups.id });
      if (rows.length === 1) return 'archived';

      const existing = await db
        .select({ status: groups.status })
        .from(groups)
        .where(and(eq(groups.id, groupId), eq(groups.organiserUserId, organiserUserId)))
        .limit(1);
      if (!existing[0]) return 'not_found';
      if (existing[0].status === 'archived') return 'already_archived';
      return 'not_found';
    },
  };
}