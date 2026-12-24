import type { AssignmentRevealResponse } from '@/lib/validation/schemas';
import { RevealServiceError, type RevealStore } from './reveal-types';

export async function revealInvitationAssignment(
  store: RevealStore,
  tokenHash: string,
): Promise<AssignmentRevealResponse> {
  const outcome = await store.revealAssignmentByTokenHash(tokenHash);
  switch (outcome.status) {
    case 'revealed':
      return outcome.data;
    case 'not_found':
      throw new RevealServiceError(
        'INVITATION_NOT_FOUND',
        'This invitation link is invalid or has been replaced.',
      );
    case 'group_invalid_settings':
      throw new RevealServiceError(
        'GROUP_INVALID_SETTINGS',
        'Wish-list-only celebrations do not have draw assignments to reveal.',
      );
    case 'group_not_editable':
      throw new RevealServiceError(
        'GROUP_NOT_EDITABLE',
        'This celebration has been archived and can no longer be revealed.',
      );
    case 'group_not_drawn':
      throw new RevealServiceError(
        'GROUP_NOT_DRAWN',
        'Names have not been drawn for this celebration yet.',
      );
    case 'invitation_not_accepted':
      throw new RevealServiceError(
        'INVITATION_NOT_ACCEPTED',
        'Please accept your invitation before revealing your assignment.',
      );
    case 'participant_not_in_draw':
      throw new RevealServiceError(
        'PARTICIPANT_NOT_IN_DRAW',
        'You are not included in the draw for this celebration.',
      );
    case 'assignment_not_found':
      throw new RevealServiceError(
        'ASSIGNMENT_NOT_FOUND',
        'No assignment was found for the current draw round.',
      );
  }
}
