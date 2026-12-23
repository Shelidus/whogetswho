import type { GroupStatus, GroupType } from '@/lib/groups/types';
import type { ParticipantInviteStatus } from '@/lib/participants/types';

/** Safe group summary exposed to a participant holding a valid invite token. */
export interface InvitationGroupSummary {
  title: string;
  type: GroupType;
  status: GroupStatus;
  occasion: string;
  eventDate: string | null;
  budgetMinor: number | null;
  currency: string;
  description: string | null;
}

export interface InvitationParticipantSummary {
  name: string;
  inviteStatus: ParticipantInviteStatus;
}

export interface InvitationAuthenticatedUser {
  id: string;
  email: string;
}

export type InvitationLookupOutcome =
  | {
      status: 'found';
      group: InvitationGroupSummary;
      participant: InvitationParticipantSummary;
    }
  | { status: 'not_found' };

export type InvitationAcceptOutcome =
  | {
      status: 'accepted';
      group: InvitationGroupSummary;
      participant: InvitationParticipantSummary;
    }
  | { status: 'not_found' };

export interface InvitationRecord {
  group: InvitationGroupSummary;
  participant: InvitationParticipantSummary;
}

export interface InvitationStore {
  /** Read-only lookup by token hash. Never reads assignments. */
  findInvitationByTokenHash(tokenHash: string): Promise<InvitationLookupOutcome>;
  /**
   * Idempotently accepts by token hash. `pending` becomes `joined`; `joined`
   * and `opened_reveal` are preserved. A null `userId` is linked only when the
   * authenticated user's normalized email matches the stored participant email.
   */
  acceptInvitationByTokenHash(
    tokenHash: string,
    authenticatedUser: InvitationAuthenticatedUser | null,
  ): Promise<InvitationAcceptOutcome>;
}

export type InvitationApiErrorCode =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN_ORIGIN'
  | 'VALIDATION_ERROR'
  | 'INVALID_JSON'
  | 'INVITATION_NOT_FOUND'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

export class InvitationServiceError extends Error {
  constructor(
    readonly code: 'INVITATION_NOT_FOUND',
    message: string,
  ) {
    super(message);
    this.name = 'InvitationServiceError';
  }
}
