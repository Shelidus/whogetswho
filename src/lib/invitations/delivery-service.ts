import { createInviteToken as defaultCreateInviteToken } from '@/lib/auth/tokens';
import { appOriginSchema } from '@/lib/env';
import type { GeneratedTokenPair } from '@/lib/auth/tokens';
import { buildInviteEmail } from '@/lib/mail/templates';
import type { MailProvider, MailProviderName } from '@/lib/mail/provider';
import {
  InviteDeliveryServiceError,
  type InviteDeliveryStore,
} from './delivery-types';

const DELIVERY_FAILED_MESSAGE =
  "We couldn't send the invitation email. The participant's previous link has been revoked; replace the link to share it manually.";

export interface SendInviteOptions {
  inviteTokenSecret: string;
  appOrigin: string;
  /** Optional test seam; production uses cryptographically random tokens. */
  createInviteToken?: (secret: string) => GeneratedTokenPair;
}

function assertTokenSecret(secret: string): void {
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('Invite token secret is not configured.');
  }
}

function buildInviteFragmentUrl(appOrigin: string, token: string): string {
  const url = new URL('/i', appOrigin);
  url.hash = encodeURIComponent(token);
  return url.toString();
}

/**
 * Rotate-then-send invitation delivery:
 * 1. generate a fresh raw token and hash,
 * 2. commit the new hash (invalidating the previous link),
 * 3. send the email while the raw token exists only in memory,
 * 4. persist metadata-only outcome.
 *
 * Failed delivery never retries automatically and never returns/records the
 * raw token, invite URL, or recipient email.
 */
export async function sendInvitationEmail(
  store: InviteDeliveryStore,
  mailProvider: MailProvider,
  providerName: MailProviderName,
  params: {
    groupId: string;
    organiserUserId: string;
    participantId: string;
  },
  options: SendInviteOptions,
): Promise<{ sent: true }> {
  assertTokenSecret(options.inviteTokenSecret);
  const appOrigin = appOriginSchema.parse(options.appOrigin);
  const generateToken = options.createInviteToken ?? defaultCreateInviteToken;
  const generated = generateToken(options.inviteTokenSecret);
  const inviteUrl = buildInviteFragmentUrl(appOrigin, generated.token);

  const rotated = await store.rotateTokenForDelivery(
    params.groupId,
    params.organiserUserId,
    params.participantId,
    generated.tokenHash,
  );

  switch (rotated.status) {
    case 'group_not_found':
      throw new InviteDeliveryServiceError('GROUP_NOT_FOUND', 'Group not found.');
    case 'group_not_editable':
      throw new InviteDeliveryServiceError(
        'GROUP_NOT_EDITABLE',
        'Archived groups cannot send invitations.',
      );
    case 'participant_not_found':
      throw new InviteDeliveryServiceError('PARTICIPANT_NOT_FOUND', 'Participant not found.');
    case 'participant_no_email':
      throw new InviteDeliveryServiceError(
        'PARTICIPANT_NO_EMAIL',
        'Add an email address for this participant before sending an invitation.',
      );
    case 'ready':
      break;
  }

  const { target } = rotated;
  const message = buildInviteEmail({
    to: target.participantEmail,
    participantName: target.participantName,
    groupTitle: target.groupTitle,
    occasion: target.groupOccasion,
    eventDate: target.groupEventDate,
    inviteUrl,
  });

  try {
    const result = await mailProvider.send(message);
    // Metadata insert failure must not turn an already-delivered email into a
    // user-visible failure that could cause another rotation/send click.
    try {
      await store.recordDelivery({
        groupId: target.groupId,
        participantId: target.participantId,
        status: 'sent',
        provider: result.provider,
        providerMessageId: result.id,
        errorCode: null,
      });
    } catch {
      // Intentionally ignored; never log token/URL/email content.
    }
    return { sent: true };
  } catch {
    try {
      await store.recordDelivery({
        groupId: target.groupId,
        participantId: target.participantId,
        status: 'failed',
        provider: providerName,
        providerMessageId: null,
        errorCode: 'MAIL_PROVIDER_ERROR',
      });
    } catch {
      // Metadata failures must not mask the explicit delivery failure.
    }
    throw new InviteDeliveryServiceError('INVITE_DELIVERY_FAILED', DELIVERY_FAILED_MESSAGE);
  }
}
