import type {
  FeasibilityBottleneck,
  FeasibilityResult,
  MatchingErrorCode,
} from '@/lib/matching/types';
import type { GroupExcludeMode } from '@/lib/groups/types';
import type { ExclusionRule } from '@/lib/validation/exclusions';

export type ManagedExcludeMode = 'none' | 'manual';

export interface ExclusionsSnapshot {
  excludeMode: GroupExcludeMode;
  rules: ExclusionRule[];
}

export type GetExclusionsOutcome =
  | { status: 'found'; excludeMode: GroupExcludeMode; rules: ExclusionRule[] }
  | { status: 'group_not_found' };

export interface ReplaceExclusionsData {
  excludeMode: ManagedExcludeMode;
  rules: ExclusionRule[];
}

export type ReplaceExclusionsOutcome =
  | { status: 'updated'; rules: ExclusionRule[] }
  | { status: 'group_not_found' }
  | { status: 'group_not_editable' }
  | { status: 'group_invalid_settings' }
  | { status: 'invalid_rules'; fieldErrors: Record<string, string[]> }
  | { status: 'infeasible'; result: FeasibilityResult };

/**
 * Group-scoped exclusion persistence. Every method enforces organiser ownership
 * and returns a discriminated outcome so callers never need to leak database
 * details or distinguish missing vs. foreign resources.
 */
export interface ExclusionStore {
  getExclusions(groupId: string, organiserUserId: string): Promise<GetExclusionsOutcome>;
  replaceExclusions(
    groupId: string,
    organiserUserId: string,
    data: ReplaceExclusionsData,
  ): Promise<ReplaceExclusionsOutcome>;
}

export interface FeasibilityFailureBody {
  feasible: false;
  reason: string;
  code?: MatchingErrorCode;
  bottleneck?: FeasibilityBottleneck;
}

export type ExclusionServiceErrorCode =
  | 'GROUP_NOT_FOUND'
  | 'GROUP_NOT_EDITABLE'
  | 'GROUP_INVALID_SETTINGS'
  | 'VALIDATION_ERROR'
  | 'EXCLUSIONS_INFEASIBLE';

export class ExclusionServiceError extends Error {
  constructor(
    readonly code: ExclusionServiceErrorCode,
    message: string,
    readonly fieldErrors?: Record<string, string[]>,
    readonly feasibility?: FeasibilityResult,
  ) {
    super(message);
    this.name = 'ExclusionServiceError';
  }
}
