import {
  type BipartiteGraph,
  type ExclusionRule,
  MatchingError,
  type MatchingInput,
  type MatchingOptions,
  type ParticipantId,
} from './types';

export const DEFAULT_MIN_GROUP_SIZE = 3;
export const DEFAULT_MAX_GROUP_SIZE = 500;
export const DEFAULT_MIN_SIZE_FOR_EXCLUSIONS = 4;

/**
 * Validates input constraints and constructs the allowed directed bipartite graph
 * G = (L, R, A), where L = R = participant indices and (u, v) in A iff u != v and
 * (u, v) is not excluded.
 */
export function buildBipartiteGraph(
  input: MatchingInput,
  options: MatchingOptions = {},
): BipartiteGraph {
  const minGroupSize = options.minGroupSize ?? DEFAULT_MIN_GROUP_SIZE;
  const maxGroupSize = options.maxGroupSize ?? DEFAULT_MAX_GROUP_SIZE;
  const minSizeForExclusions = options.minSizeForExclusions ?? DEFAULT_MIN_SIZE_FOR_EXCLUSIONS;

  const participantIds = [...input.participantIds];
  const n = participantIds.length;

  if (n < minGroupSize) {
    throw new MatchingError(
      'GROUP_TOO_SMALL',
      `At least ${minGroupSize} active participants are required (received ${n}).`,
    );
  }
  if (n > maxGroupSize) {
    throw new MatchingError(
      'GROUP_TOO_LARGE',
      `At most ${maxGroupSize} active participants are supported (received ${n}).`,
    );
  }

  const indexById = new Map<ParticipantId, number>();
  for (let i = 0; i < n; i++) {
    const id = participantIds[i]!;
    if (!id || id.trim().length === 0) {
      throw new MatchingError('INVALID_INPUT', `Participant ID at index ${i} must be non-empty.`);
    }
    if (indexById.has(id)) {
      throw new MatchingError(
        'DUPLICATE_PARTICIPANT',
        `Duplicate participant ID "${id}" is not allowed.`,
      );
    }
    indexById.set(id, i);
  }

  // Self-assignments are always forbidden.
  const forbidden: Set<number>[] = Array.from({ length: n }, (_, i) => new Set([i]));
  const rawExclusions: readonly ExclusionRule[] = input.exclusions ?? [];

  let effectiveExclusionCount = 0;
  for (const rule of rawExclusions) {
    const u = indexById.get(rule.giverId);
    const v = indexById.get(rule.excludedId);
    if (u === undefined) {
      throw new MatchingError(
        'UNKNOWN_PARTICIPANT',
        `Exclusion references unknown giver participant "${rule.giverId}".`,
      );
    }
    if (v === undefined) {
      throw new MatchingError(
        'UNKNOWN_PARTICIPANT',
        `Exclusion references unknown excluded participant "${rule.excludedId}".`,
      );
    }
    // Self-exclusions are redundant because self-assignment is always prohibited.
    if (u === v) {
      continue;
    }

    const direction = rule.direction ?? 'mutual';
    if (!forbidden[u]!.has(v)) {
      forbidden[u]!.add(v);
      effectiveExclusionCount++;
    }
    if (direction === 'mutual' && !forbidden[v]!.has(u)) {
      forbidden[v]!.add(u);
      effectiveExclusionCount++;
    }
  }

  if (effectiveExclusionCount > 0 && n < minSizeForExclusions) {
    throw new MatchingError(
      'EXCLUSIONS_NOT_ALLOWED_FOR_GROUP_SIZE',
      `Exclusions require at least ${minSizeForExclusions} active participants (received ${n}).`,
    );
  }

  const adjacency: number[][] = Array.from({ length: n }, (_, u) => {
    const blocked = forbidden[u]!;
    const allowed: number[] = [];
    for (let v = 0; v < n; v++) {
      if (!blocked.has(v)) {
        allowed.push(v);
      }
    }
    return allowed;
  });

  return {
    participantIds,
    indexById,
    adjacency,
    forbidden,
    effectiveExclusionCount,
  };
}
