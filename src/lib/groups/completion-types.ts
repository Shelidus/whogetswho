import type { inviteStatusEnum } from '@/lib/db/schema';
import type { GeneratedTokenPair } from '@/lib/auth/tokens';
import type { FeasibilityResult } from '@/lib/matching/types';
import type { DirectedExclusionRow } from '@/lib/validation/exclusions';
import type { GroupRecord, GroupType } from './types';

export type GroupCompletionExcludeMode = 'none' | 'manual';
export type GroupCompletionInviteStatus = (typeof inviteStatusEnum.enumValues)[number];

export interface GroupCompletionParticipantInput {
  clientId: string;
  /** Server-generated participant UUID; never sourced from the client payload. */
  id: string;
  /** Authenticated session user ID for the organiser; null for all others. */
  userId: string | null;
  name: string;
  /** Session email for the organiser; optional supplied email/null for others. */
  email: string | null;
  participatesInDraw: boolean;
  isOrganiser: boolean;
  /** HMAC-SHA256 digest from createInviteToken(); never a raw token. */
  inviteTokenHash: string;
}

export interface GroupCompletionData {
  type: GroupType;
  title: string;
  occasion: string;
  eventDate: string;
  budgetMinor: number;
  currency: string;
  message: string;
  excludeMode: GroupCompletionExcludeMode;
  participants: GroupCompletionParticipantInput[];
  /** Expanded directed rows mapped to participant UUIDs. */
  exclusions: DirectedExclusionRow[];
}

export interface CompletedGroupParticipantRecord {
  id: string;
  clientId: string;
  name: string;
  participatesInDraw: boolean;
  isOrganiser: boolean;
  inviteStatus: GroupCompletionInviteStatus;
  createdAt: Date;
}

export interface GroupCompletionStoreResult {
  group: GroupRecord;
  participants: CompletedGroupParticipantRecord[];
}

export interface GroupCompletionStore {
  completeGroup(
    organiserUserId: string,
    data: GroupCompletionData,
  ): Promise<GroupCompletionStoreResult>;
}

export interface GroupCompletionParticipantResult extends CompletedGroupParticipantRecord {
  inviteUrl: string;
}

export type GroupCompletionOutcome =
  | {
      status: 'completed';
      group: GroupRecord;
      participants: GroupCompletionParticipantResult[];
    }
  | { status: 'infeasible'; result: FeasibilityResult };

export interface CompleteGroupOrganiser {
  id: string;
  email: string;
}

export interface CompleteGroupOptions {
  inviteTokenSecret: string;
  appOrigin: string;
  /** Optional test seams; production uses randomUUID and createInviteToken(). */
  generateParticipantId?: () => string;
  createInviteToken?: (secret: string) => GeneratedTokenPair;
}
