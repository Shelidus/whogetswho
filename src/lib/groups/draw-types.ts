import type { FeasibilityResult } from '@/lib/matching/types';

export interface GroupDrawSuccess {
  status: 'drawn';
  drawnAt: Date;
  count: number;
}

export interface GroupRedrawSuccess {
  status: 'drawn';
  drawRound: number;
}

export type GroupDrawOutcome =
  | GroupDrawSuccess
  | { status: 'group_not_found' }
  | { status: 'group_invalid_settings' }
  | { status: 'group_already_drawn' }
  | { status: 'group_not_editable' }
  | { status: 'infeasible'; result: FeasibilityResult };

export type GroupRedrawOutcome =
  | GroupRedrawSuccess
  | { status: 'group_not_found' }
  | { status: 'group_invalid_settings' }
  | { status: 'group_not_drawn' }
  | { status: 'group_not_editable' }
  | { status: 'infeasible'; result: FeasibilityResult };

/**
 * Group-scoped draw persistence. Every method enforces organiser ownership and
 * returns a discriminated outcome without exposing assignment mappings.
 */
export interface GroupDrawStore {
  drawGroup(groupId: string, organiserUserId: string): Promise<GroupDrawOutcome>;
  redrawGroup(groupId: string, organiserUserId: string): Promise<GroupRedrawOutcome>;
}

export type DrawServiceErrorCode =
  | 'GROUP_NOT_FOUND'
  | 'GROUP_INVALID_SETTINGS'
  | 'GROUP_ALREADY_DRAWN'
  | 'GROUP_NOT_DRAWN'
  | 'GROUP_NOT_EDITABLE'
  | 'DRAW_INFEASIBLE';

export class DrawServiceError extends Error {
  constructor(
    readonly code: DrawServiceErrorCode,
    message: string,
    readonly feasibility?: FeasibilityResult,
  ) {
    super(message);
    this.name = 'DrawServiceError';
  }
}
