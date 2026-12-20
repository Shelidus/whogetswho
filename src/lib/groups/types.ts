import type {
  excludeModeEnum,
  groupStatusEnum,
  groupTypeEnum,
  inviteStatusEnum,
} from '@/lib/db/schema';

export type GroupType = (typeof groupTypeEnum.enumValues)[number];
export type GroupStatus = (typeof groupStatusEnum.enumValues)[number];
export type GroupExcludeMode = (typeof excludeModeEnum.enumValues)[number];

export interface GroupRecord {
  id: string;
  organiserUserId: string;
  type: GroupType;
  status: GroupStatus;
  title: string;
  occasion: string;
  eventDate: string | null;
  budgetMinor: number | null;
  currency: string;
  message: string | null;
  excludeMode: GroupExcludeMode;
  drawnAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface GroupParticipantRecord {
  id: string;
  name: string;
  participatesInDraw: boolean;
  isOrganiser: boolean;
  inviteStatus: (typeof inviteStatusEnum.enumValues)[number];
  createdAt: Date;
}

export interface GroupListItem extends GroupRecord {
  participantCount: number;
}

export interface GroupDetailsRecord {
  group: GroupRecord;
  participants: GroupParticipantRecord[];
}

export interface GroupCreateData {
  type: GroupType;
  title: string;
  occasion: string;
  eventDate: string | null;
  budgetMinor: number | null;
  currency: string;
  message: string | null;
  excludeMode: GroupExcludeMode;
}

export interface GroupUpdateData {
  title?: string;
  occasion?: string;
  eventDate?: string | null;
  budgetMinor?: number | null;
  currency?: string;
  message?: string | null;
  excludeMode?: GroupExcludeMode;
}

export interface GroupStore {
  createGroup(organiserUserId: string, data: GroupCreateData): Promise<GroupRecord>;
  listOwnedGroups(
    organiserUserId: string,
    params: { limit: number; offset: number },
  ): Promise<{ items: GroupListItem[]; total: number }>;
  findOwnedGroup(groupId: string, organiserUserId: string): Promise<GroupRecord | null>;
  listGroupParticipants(groupId: string): Promise<GroupParticipantRecord[]>;
  updateOwnedEditableGroup(
    groupId: string,
    organiserUserId: string,
    data: GroupUpdateData,
  ): Promise<GroupRecord | null>;
  archiveOwnedGroup(
    groupId: string,
    organiserUserId: string,
  ): Promise<'archived' | 'already_archived' | 'not_found'>;
}

export class GroupServiceError extends Error {
  constructor(
    readonly code: 'GROUP_NOT_FOUND' | 'GROUP_NOT_EDITABLE' | 'GROUP_INVALID_SETTINGS',
    message: string,
  ) {
    super(message);
    this.name = 'GroupServiceError';
  }
}