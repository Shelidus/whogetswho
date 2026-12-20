import type { GroupCreateData, GroupDetailsRecord, GroupStore, GroupUpdateData } from './types';
import { GroupServiceError } from './types';

export async function createGroup(
  store: GroupStore,
  organiserUserId: string,
  data: GroupCreateData,
) {
  return store.createGroup(organiserUserId, data);
}

export async function listGroups(
  store: GroupStore,
  organiserUserId: string,
  params: { limit: number; page: number },
) {
  const offset = (params.page - 1) * params.limit;
  const result = await store.listOwnedGroups(organiserUserId, { limit: params.limit, offset });
  return { ...result, page: params.page, limit: params.limit };
}

export async function getGroupDetails(
  store: GroupStore,
  groupId: string,
  organiserUserId: string,
): Promise<GroupDetailsRecord> {
  const group = await store.findOwnedGroup(groupId, organiserUserId);
  if (!group) throw new GroupServiceError('GROUP_NOT_FOUND', 'Group not found.');
  const participants = await store.listGroupParticipants(groupId);
  return { group, participants };
}

export async function updateGroup(
  store: GroupStore,
  groupId: string,
  organiserUserId: string,
  data: GroupUpdateData,
) {
  const current = await store.findOwnedGroup(groupId, organiserUserId);
  if (!current) throw new GroupServiceError('GROUP_NOT_FOUND', 'Group not found.');
  if (current.status !== 'draft' && current.status !== 'open') {
    throw new GroupServiceError(
      'GROUP_NOT_EDITABLE',
      'Groups can only be updated while in draft or open status.',
    );
  }
  if (current.type === 'wishlist_only' && data.excludeMode && data.excludeMode !== 'none') {
    throw new GroupServiceError(
      'GROUP_INVALID_SETTINGS',
      'Wish-list-only groups do not use draw exclusions.',
    );
  }

  const updated = await store.updateOwnedEditableGroup(groupId, organiserUserId, data);
  if (updated) return updated;
  const latest = await store.findOwnedGroup(groupId, organiserUserId);
  if (!latest) throw new GroupServiceError('GROUP_NOT_FOUND', 'Group not found.');
  throw new GroupServiceError(
    'GROUP_NOT_EDITABLE',
    'Groups can only be updated while in draft or open status.',
  );
}

export async function archiveGroup(store: GroupStore, groupId: string, organiserUserId: string) {
  const result = await store.archiveOwnedGroup(groupId, organiserUserId);
  if (result === 'not_found') throw new GroupServiceError('GROUP_NOT_FOUND', 'Group not found.');
  return { status: 'archived' as const, alreadyArchived: result === 'already_archived' };
}