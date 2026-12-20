export type ParticipantId = string;

/**
 * Exclusion rule between two distinct participants.
 * - `mutual` (default): neither participant may be assigned the other.
 * - `one_way`: `giverId` may not be assigned `excludedId`, though the reverse is allowed.
 */
export interface ExclusionRule {
  giverId: ParticipantId;
  excludedId: ParticipantId;
  direction?: 'mutual' | 'one_way';
}

export interface MatchingInput {
  participantIds: readonly ParticipantId[];
  exclusions?: readonly ExclusionRule[];
}

export interface MatchingOptions {
  /** Minimum number of active drawing participants (default: 3). */
  minGroupSize?: number;
  /** Maximum number of active drawing participants (default: 500). */
  maxGroupSize?: number;
  /**
   * Minimum group size required before any exclusions are permitted (default: 4).
   * Matches the invariant that 3-person derangements are brittle under exclusions.
   */
  minSizeForExclusions?: number;
}

export interface DrawOptions extends MatchingOptions {
  /**
   * Maximum Fisher–Yates rejection-sampling attempts before falling back to the
   * non-uniform valid solver (default: 2_000).
   */
  maxRejectionAttempts?: number;
  /**
   * When true, prefer matchings without 2-cycles (A -> B and B -> A).
   * Guaranteed only when discovered during sampling; never causes an otherwise
   * feasible group to fail.
   */
  avoidTwoCycles?: boolean;
  /**
   * Optional CSPRNG integer generator matching `crypto.randomInt(min, max)` semantics:
   * returns an integer in `[min, max)`. Defaults to `node:crypto.randomInt`.
   * Exposed primarily for deterministic unit testing of fallback paths.
   */
  randomInt?: (min: number, max: number) => number;
}

export type MatchingErrorCode =
  | 'INVALID_INPUT'
  | 'GROUP_TOO_SMALL'
  | 'GROUP_TOO_LARGE'
  | 'DUPLICATE_PARTICIPANT'
  | 'UNKNOWN_PARTICIPANT'
  | 'EXCLUSIONS_NOT_ALLOWED_FOR_GROUP_SIZE'
  | 'INFEASIBLE'
  | 'INTERNAL_INVARIANT_VIOLATION';

export interface FeasibilityBottleneck {
  /** Subset S of givers whose combined allowed receivers N(S) satisfy |N(S)| < |S|. */
  giverIds: ParticipantId[];
  /** Combined allowed receivers N(S) reachable from `giverIds`. */
  allowedReceiverIds: ParticipantId[];
}

export interface FeasibilityResult {
  feasible: boolean;
  participantCount: number;
  maxMatchingSize: number;
  code?: MatchingErrorCode;
  reason?: string;
  /** Exact Hall's Marriage Theorem witness when infeasible due to exclusion constraints. */
  bottleneck?: FeasibilityBottleneck;
}

export interface Assignment {
  giverId: ParticipantId;
  receiverId: ParticipantId;
}

/**
 * Explicitly reports how an assignment was produced so callers never assume
 * non-uniform fallback draws are uniformly random.
 * - `uniform_rejection`: exact uniform draw over valid matchings (conditional on
 *   acceptance of a Fisher–Yates permutation from a CSPRNG).
 * - `fallback_non_uniform`: guaranteed-valid matching produced by randomized
 *   augmenting-path search; NOT guaranteed to be uniformly distributed.
 */
export type SamplingMethod = 'uniform_rejection' | 'fallback_non_uniform';

export interface DrawResult {
  assignments: Assignment[];
  samplingMethod: SamplingMethod;
  attemptsUsed: number;
  /** True when the returned matching contains no 2-cycles (A -> B and B -> A). */
  hasTwoCycles: boolean;
}

export class MatchingError extends Error {
  readonly code: MatchingErrorCode;
  readonly bottleneck?: FeasibilityBottleneck;

  constructor(code: MatchingErrorCode, message: string, bottleneck?: FeasibilityBottleneck) {
    super(message);
    this.name = 'MatchingError';
    this.code = code;
    this.bottleneck = bottleneck;
  }
}

export interface BipartiteGraph {
  participantIds: ParticipantId[];
  indexById: Map<ParticipantId, number>;
  /** Adjacency list: `adjacency[u]` holds allowed receiver indices `v` for giver `u`. */
  adjacency: number[][];
  /** Fast O(1) forbidden check: `forbidden[u]` contains excluded receiver indices (including `u`). */
  forbidden: Set<number>[];
  effectiveExclusionCount: number;
}
