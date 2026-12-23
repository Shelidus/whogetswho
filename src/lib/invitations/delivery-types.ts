import type { GroupStatus, GroupType } from '@/lib/groups/types';
import type { MailProviderName } from '@/lib/mail/provider';

export interface InviteDeliveryTarget {
  groupId: string;
  groupTitle: string;
  groupOccasion: string;
  groupEventDate: string | null;
  groupType: GroupType;
  groupStatus: GroupStatus;
  participantId: string;
  participantName: string;
  /** Internal-only recipient address; never returned to organisers. */
  participantEmail: string;
}

export type PrepareInviteDeliveryOutcome =
  | { status: 'ready'; target: InviteDeliveryTarget }
  | { status: 'group_not_found' }
  | { status: 'group_not_editable' }
  | { status: 'participant_not_found' }
  | { status: 'participant_no_email' };

export interface InviteDeliveryRecordInput {
  groupId: string;
  participantId: string;
  status: 'sent' | 'failed';
  provider: MailProviderName;
  providerMessageId: string | null;
  errorCode: string | null;
}

export interface InviteDeliveryStore {
  /**
   * Atomically verifies ownership/editability and that the participant has an
   * email, rotates the invitation token hash, and returns the internal mail
   * target. The new hash is committed before any email send is attempted.
   */
  rotateTokenForDelivery(
    groupId: string,
    organiserUserId: string,
    participantId: string,
    inviteTokenHash: string,
  ): Promise<PrepareInviteDeliveryOutcome>;
  /** Persists metadata only; never token/body/URL/email content. */
  recordDelivery(record: InviteDeliveryRecordInput): Promise<void>;
}

export type InviteDeliveryServiceErrorCode =
  | 'GROUP_NOT_FOUND'
  | 'GROUP_NOT_EDITABLE'
  | 'PARTICIPANT_NOT_FOUND'
  | 'PARTICIPANT_NO_EMAIL'
  | 'INVITE_DELIVERY_FAILED';

export class InviteDeliveryServiceError extends Error {
  constructor(
    readonly code: InviteDeliveryServiceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'InviteDeliveryServiceError';
  }
}

export type InviteDeliveryApiErrorCode =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN_ORIGIN'
  | 'INVALID_GROUP_ID'
  | 'INVALID_PARTICIPANT_ID'
  | 'VALIDATION_ERROR'
  | 'INVALID_JSON'
  | 'GROUP_NOT_FOUND'
  | 'GROUP_NOT_EDITABLE'
  | 'PARTICIPANT_NOT_FOUND'
  | 'PARTICIPANT_NO_EMAIL'
  | 'INVITE_DELIVERY_FAILED'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';
