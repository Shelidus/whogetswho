import type { AssignmentRevealResponse } from '@/lib/validation/schemas';

export type RevealOutcome =
  | { status: 'revealed'; data: AssignmentRevealResponse }
  | { status: 'not_found' }
  | { status: 'group_invalid_settings' }
  | { status: 'group_not_editable' }
  | { status: 'group_not_drawn' }
  | { status: 'invitation_not_accepted' }
  | { status: 'participant_not_in_draw' }
  | { status: 'assignment_not_found' };

export interface RevealStore {
  /**
   * Atomically verifies invitation/group/draw state under a group-row lock,
   * retrieves only the caller's own current-round assignment, and idempotently
   * marks `opened_reveal` while preserving the original `revealedAt` timestamp.
   */
  revealAssignmentByTokenHash(tokenHash: string): Promise<RevealOutcome>;
}

export type RevealServiceErrorCode =
  | 'INVITATION_NOT_FOUND'
  | 'GROUP_INVALID_SETTINGS'
  | 'GROUP_NOT_EDITABLE'
  | 'GROUP_NOT_DRAWN'
  | 'INVITATION_NOT_ACCEPTED'
  | 'PARTICIPANT_NOT_IN_DRAW'
  | 'ASSIGNMENT_NOT_FOUND';

export type RevealApiErrorCode =
  | RevealServiceErrorCode
  | 'FORBIDDEN_ORIGIN'
  | 'VALIDATION_ERROR'
  | 'INVALID_JSON'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

export class RevealServiceError extends Error {
  constructor(
    readonly code: RevealServiceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'RevealServiceError';
  }
}
