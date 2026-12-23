import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { groups, participants } from '@/lib/db/schema';
import type { ParticipantInviteStatus } from '@/lib/participants/types';
import type {
  InvitationAuthenticatedUser,
  InvitationGroupSummary,
  InvitationLookupOutcome,
  InvitationAcceptOutcome,
  InvitationStore,
} from './types';

const invitationSelection = {
  groupTitle: groups.title,
  groupType: groups.type,
  groupStatus: groups.status,
  groupOccasion: groups.occasion,
  groupEventDate: groups.eventDate,
  groupBudgetMinor: groups.budgetMinor,
  groupCurrency: groups.currency,
  groupDescription: groups.message,
  participantId: participants.id,
  participantName: participants.name,
  participantInviteStatus: participants.inviteStatus,
};

interface InvitationRow {
  groupTitle: string;
  groupType: InvitationGroupSummary['type'];
  groupStatus: InvitationGroupSummary['status'];
  groupOccasion: string;
  groupEventDate: string | null;
  groupBudgetMinor: number | null;
  groupCurrency: string;
  groupDescription: string | null;
  participantId: string;
  participantName: string;
  participantInviteStatus: ParticipantInviteStatus;
}

function toInvitationResult(row: InvitationRow) {
  return {
    group: {
      title: row.groupTitle,
      type: row.groupType,
      status: row.groupStatus,
      occasion: row.groupOccasion,
      eventDate: row.groupEventDate,
      budgetMinor: row.groupBudgetMinor,
      currency: row.groupCurrency,
      description: row.groupDescription,
    },
    participant: {
      name: row.participantName,
      inviteStatus: row.participantInviteStatus,
    },
  };
}

function normalizeEmail(email: string | null): string | null {
  if (email === null) return null;
  const normalized = email.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

function shouldLinkUser(
  storedEmail: string | null,
  storedUserId: string | null,
  authenticatedUser: InvitationAuthenticatedUser | null,
): boolean {
  if (!authenticatedUser || storedUserId !== null) return false;
  const participantEmail = normalizeEmail(storedEmail);
  const userEmail = normalizeEmail(authenticatedUser.email);
  return participantEmail !== null && userEmail !== null && participantEmail === userEmail;
}

export function createDrizzleInvitationStore(db = getDb()): InvitationStore {
  return {
    async findInvitationByTokenHash(tokenHash): Promise<InvitationLookupOutcome> {
      const rows = await db
        .select(invitationSelection)
        .from(participants)
        .innerJoin(groups, eq(participants.groupId, groups.id))
        .where(eq(participants.inviteTokenHash, tokenHash))
        .limit(1);
      const row = rows[0];
      if (!row) return { status: 'not_found' };
      return { status: 'found', ...toInvitationResult(row) };
    },

    async acceptInvitationByTokenHash(tokenHash, authenticatedUser): Promise<InvitationAcceptOutcome> {
      return db.transaction(async (tx) => {
        // Lock the participant row so concurrent acceptance is idempotent and
        // token rotation waits/rechecks the credential hash.
        const rows = await tx
          .select({
            ...invitationSelection,
            participantGroupId: participants.groupId,
            participantEmail: participants.email,
            participantUserId: participants.userId,
          })
          .from(participants)
          .innerJoin(groups, eq(participants.groupId, groups.id))
          .where(eq(participants.inviteTokenHash, tokenHash))
          .limit(1)
          .for('update', { of: participants });
        const row = rows[0];
        if (!row) return { status: 'not_found' as const };

        const joinPending = row.participantInviteStatus === 'pending';
        const linkUser = shouldLinkUser(row.participantEmail, row.participantUserId, authenticatedUser);
        if (joinPending || linkUser) {
          await tx
            .update(participants)
            .set({
              ...(joinPending ? { inviteStatus: 'joined' as const } : {}),
              ...(linkUser && authenticatedUser ? { userId: authenticatedUser.id } : {}),
            })
            .where(eq(participants.id, row.participantId));
        }

        const result = toInvitationResult(row);
        return {
          status: 'accepted' as const,
          group: result.group,
          participant: {
            ...result.participant,
            inviteStatus: joinPending ? ('joined' as const) : result.participant.inviteStatus,
          },
        };
      });
    },
  };
}
