import {
  DrawServiceError,
  type GroupDrawStore,
  type GroupDrawSuccess,
  type GroupRedrawSuccess,
} from './draw-types';

const DEFAULT_INFEASIBLE_REASON = 'A fair draw is not possible for this group.';

export async function drawGroup(
  store: GroupDrawStore,
  groupId: string,
  organiserUserId: string,
): Promise<GroupDrawSuccess> {
  const result = await store.drawGroup(groupId, organiserUserId);
  switch (result.status) {
    case 'drawn':
      return { status: 'drawn', drawnAt: result.drawnAt, count: result.count };
    case 'group_not_found':
      throw new DrawServiceError('GROUP_NOT_FOUND', 'Group not found.');
    case 'group_invalid_settings':
      throw new DrawServiceError(
        'GROUP_INVALID_SETTINGS',
        'Wish-list-only groups do not have a draw.',
      );
    case 'group_already_drawn':
      throw new DrawServiceError(
        'GROUP_ALREADY_DRAWN',
        'This group has already been drawn. Use explicit redraw confirmation to run a new draw.',
      );
    case 'group_not_editable':
      throw new DrawServiceError(
        'GROUP_NOT_EDITABLE',
        'Archived groups cannot be drawn or modified.',
      );
    case 'infeasible':
      throw new DrawServiceError(
        'DRAW_INFEASIBLE',
        result.result.reason ?? DEFAULT_INFEASIBLE_REASON,
        result.result,
      );
  }
}

export async function redrawGroup(
  store: GroupDrawStore,
  groupId: string,
  organiserUserId: string,
): Promise<GroupRedrawSuccess> {
  const result = await store.redrawGroup(groupId, organiserUserId);
  switch (result.status) {
    case 'drawn':
      return { status: 'drawn', drawRound: result.drawRound };
    case 'group_not_found':
      throw new DrawServiceError('GROUP_NOT_FOUND', 'Group not found.');
    case 'group_invalid_settings':
      throw new DrawServiceError(
        'GROUP_INVALID_SETTINGS',
        'Wish-list-only groups do not have draws to reset.',
      );
    case 'group_not_drawn':
      throw new DrawServiceError(
        'GROUP_NOT_DRAWN',
        'Only a group that has been drawn can be redrawn.',
      );
    case 'group_not_editable':
      throw new DrawServiceError(
        'GROUP_NOT_EDITABLE',
        'Archived groups cannot be redrawn or modified.',
      );
    case 'infeasible':
      throw new DrawServiceError(
        'DRAW_INFEASIBLE',
        result.result.reason ?? DEFAULT_INFEASIBLE_REASON,
        result.result,
      );
  }
}
