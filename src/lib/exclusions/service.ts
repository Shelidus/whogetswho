import { checkFeasibility } from '@/lib/matching/feasibility';
import type { FeasibilityResult } from '@/lib/matching/types';
import type { ExclusionRule } from '@/lib/validation/exclusions';
import {
  ExclusionServiceError,
  type ExclusionsSnapshot,
  type FeasibilityFailureBody,
  type ExclusionStore,
  type ReplaceExclusionsData,
} from './types';

const DEFAULT_INFEASIBLE_REASON = 'These exclusions make a fair draw impossible.';

export function checkExclusionFeasibility(input: {
  participantIds: readonly string[];
  exclusions: readonly ExclusionRule[];
}): FeasibilityResult {
  return checkFeasibility({
    participantIds: input.participantIds,
    exclusions: input.exclusions,
  });
}

export function buildFeasibilityFailureBody(result: FeasibilityResult): FeasibilityFailureBody {
  return {
    feasible: false,
    reason: result.reason ?? DEFAULT_INFEASIBLE_REASON,
    ...(result.code !== undefined ? { code: result.code } : {}),
    ...(result.bottleneck !== undefined ? { bottleneck: result.bottleneck } : {}),
  };
}

export async function getExclusions(
  store: ExclusionStore,
  groupId: string,
  organiserUserId: string,
): Promise<{ excludeMode: ExclusionsSnapshot['excludeMode']; rules: ExclusionRule[] }> {
  const result = await store.getExclusions(groupId, organiserUserId);
  if (result.status === 'group_not_found') {
    throw new ExclusionServiceError('GROUP_NOT_FOUND', 'Group not found.');
  }
  return { excludeMode: result.excludeMode, rules: result.rules };
}

export async function replaceExclusions(
  store: ExclusionStore,
  groupId: string,
  organiserUserId: string,
  data: ReplaceExclusionsData,
): Promise<{ rules: ExclusionRule[] }> {
  const result = await store.replaceExclusions(groupId, organiserUserId, data);
  switch (result.status) {
    case 'updated':
      return { rules: result.rules };
    case 'group_not_found':
      throw new ExclusionServiceError('GROUP_NOT_FOUND', 'Group not found.');
    case 'group_not_editable':
      throw new ExclusionServiceError(
        'GROUP_NOT_EDITABLE',
        'Exclusions can only be changed while the group is in draft or open status.',
      );
    case 'group_invalid_settings':
      throw new ExclusionServiceError(
        'GROUP_INVALID_SETTINGS',
        'Wish-list-only groups do not use draw exclusions.',
      );
    case 'invalid_rules':
      throw new ExclusionServiceError(
        'VALIDATION_ERROR',
        'Please correct the exclusion rules and try again.',
        result.fieldErrors,
      );
    case 'infeasible':
      throw new ExclusionServiceError(
        'EXCLUSIONS_INFEASIBLE',
        result.result.reason ?? DEFAULT_INFEASIBLE_REASON,
        undefined,
        result.result,
      );
  }
}
