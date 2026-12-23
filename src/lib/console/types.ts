export type ConsoleGroupType = 'draw' | 'wishlist_only';
export type ConsoleGroupStatus = 'draft' | 'open' | 'drawn' | 'archived';
export type ConsoleExcludeMode = 'none' | 'manual' | 'previous_draw';
export type ConsoleInviteStatus = 'pending' | 'joined' | 'opened_reveal';
export type ConsoleExclusionDirection = 'mutual' | 'one_way';

export interface ConsoleGroup {
  id: string;
  type: ConsoleGroupType;
  status: ConsoleGroupStatus;
  title: string;
  occasion: string;
  eventDate: string | null;
  budgetMinor: number | null;
  currency: string;
  description: string | null;
  excludeMode: ConsoleExcludeMode;
  drawnAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConsoleGroupListItem extends ConsoleGroup {
  participantCount: number;
}

export interface ConsoleParticipant {
  id: string;
  name: string;
  hasEmail: boolean;
  participatesInDraw: boolean;
  isOrganiser: boolean;
  inviteStatus: ConsoleInviteStatus;
  createdAt: string;
}

export interface ConsoleExclusionRule {
  giverId: string;
  excludedId: string;
  direction: ConsoleExclusionDirection;
}

export interface ConsoleExclusionDraftRule extends ConsoleExclusionRule {
  key: string;
}

export interface ConsoleExclusionsSnapshot {
  excludeMode: ConsoleExcludeMode;
  rules: ConsoleExclusionRule[];
}

export interface ConsoleGroupListResponse {
  groups: ConsoleGroupListItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ConsoleParticipantsResponse {
  participants: ConsoleParticipant[];
  participantCount: number;
}

export interface ConsoleCreateParticipantResponse {
  participant: ConsoleParticipant;
  inviteUrl: string;
}

export interface ConsoleInviteUrlResponse {
  inviteUrl: string;
}

export interface ConsoleSendInviteResponse {
  sent: true;
}

export interface ConsoleDrawResponse {
  status: 'drawn';
  drawnAt: string;
  count: number;
}

export interface ConsoleRedrawResponse {
  status: 'drawn';
  drawRound: number;
}

export interface ConsoleArchiveResponse {
  status: 'archived';
  alreadyArchived: boolean;
}

export interface ConsoleExclusionsSaveResponse {
  feasible: true;
  rules: ConsoleExclusionRule[];
}

export interface ConsoleIssuedLink {
  participantId: string;
  inviteUrl: string;
}
