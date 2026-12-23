import {
  InvitationServiceError,
  type InvitationAcceptOutcome,
  type InvitationAuthenticatedUser,
  type InvitationStore,
} from './types';

export async function resolveInvitation(
  store: InvitationStore,
  tokenHash: string,
): Promise<Extract<Awaited<ReturnType<InvitationStore['findInvitationByTokenHash']>>, { status: 'found' }>> {
  const outcome = await store.findInvitationByTokenHash(tokenHash);
  if (outcome.status === 'not_found') {
    throw new InvitationServiceError(
      'INVITATION_NOT_FOUND',
      'This invitation link is invalid or has been replaced.',
    );
  }
  return outcome;
}

export async function acceptInvitation(
  store: InvitationStore,
  tokenHash: string,
  authenticatedUser: InvitationAuthenticatedUser | null,
): Promise<Extract<InvitationAcceptOutcome, { status: 'accepted' }>> {
  const outcome = await store.acceptInvitationByTokenHash(tokenHash, authenticatedUser);
  if (outcome.status === 'not_found') {
    throw new InvitationServiceError(
      'INVITATION_NOT_FOUND',
      'This invitation link is invalid or has been replaced.',
    );
  }
  return outcome;
}
