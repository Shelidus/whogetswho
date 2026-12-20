import { randomInt as cryptoRandomInt } from 'node:crypto';
import { checkGraphFeasibility, runHopcroftKarp } from './feasibility';
import { buildBipartiteGraph } from './graph';
import {
  type Assignment,
  type BipartiteGraph,
  type DrawOptions,
  type DrawResult,
  MatchingError,
  type MatchingInput,
} from './types';

export const DEFAULT_MAX_REJECTION_ATTEMPTS = 2_000;

type IntRng = (min: number, max: number) => number;

function defaultCryptoRandomInt(min: number, max: number): number {
  return cryptoRandomInt(min, max);
}

/** Unbiased Fisher–Yates shuffle using a CSPRNG by default. */
function shuffleInPlace<T>(items: T[], rng: IntRng): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = rng(0, i + 1);
    const tmp = items[i]!;
    items[i] = items[j]!;
    items[j] = tmp;
  }
}

function hasAnyTwoCycle(perm: readonly number[]): boolean {
  for (let u = 0; u < perm.length; u++) {
    const v = perm[u]!;
    if (v !== u && perm[v] === u) {
      return true;
    }
  }
  return false;
}

function permToAssignments(graph: BipartiteGraph, perm: readonly number[]): Assignment[] {
  return perm.map((v, u) => ({
    giverId: graph.participantIds[u]!,
    receiverId: graph.participantIds[v]!,
  }));
}

/**
 * Verifies every hard Secret Santa invariant on a candidate assignment list.
 * Throws `MatchingError('INTERNAL_INVARIANT_VIOLATION', ...)` if any check fails.
 */
export function verifyAssignments(graph: BipartiteGraph, assignments: readonly Assignment[]): void {
  const n = graph.participantIds.length;
  if (assignments.length !== n) {
    throw new MatchingError(
      'INTERNAL_INVARIANT_VIOLATION',
      `Expected ${n} assignments, received ${assignments.length}.`,
    );
  }

  const seenGivers = new Set<number>();
  const seenReceivers = new Set<number>();

  for (const { giverId, receiverId } of assignments) {
    const u = graph.indexById.get(giverId);
    const v = graph.indexById.get(receiverId);
    if (u === undefined || v === undefined) {
      throw new MatchingError(
        'INTERNAL_INVARIANT_VIOLATION',
        `Assignment references unknown participant (${giverId} -> ${receiverId}).`,
      );
    }
    if (u === v) {
      throw new MatchingError(
        'INTERNAL_INVARIANT_VIOLATION',
        `Self-assignment detected for participant "${giverId}".`,
      );
    }
    if (seenGivers.has(u)) {
      throw new MatchingError(
        'INTERNAL_INVARIANT_VIOLATION',
        `Participant "${giverId}" appears more than once as giver.`,
      );
    }
    if (seenReceivers.has(v)) {
      throw new MatchingError(
        'INTERNAL_INVARIANT_VIOLATION',
        `Participant "${receiverId}" appears more than once as receiver.`,
      );
    }
    if (graph.forbidden[u]!.has(v)) {
      throw new MatchingError(
        'INTERNAL_INVARIANT_VIOLATION',
        `Assignment (${giverId} -> ${receiverId}) violates an exclusion rule.`,
      );
    }
    seenGivers.add(u);
    seenReceivers.add(v);
  }
}

/**
 * Attempts exact uniform sampling over all valid matchings via CSPRNG-backed
 * Fisher–Yates permutation rejection sampling.
 *
 * Proof sketch:
 *   Every permutation pi in S_n is proposed with exact probability 1 / n!.
 *   Conditioned on pi satisfying the acceptance predicate (no self-assignment,
 *   no excluded pair, and optionally no 2-cycles), every accepted matching has
 *   equal probability 1 / |M|.
 */
function tryUniformRejectionSampling(
  graph: BipartiteGraph,
  maxAttempts: number,
  avoidTwoCycles: boolean,
  rng: IntRng,
): { perm: number[]; attemptsUsed: number } | null {
  const n = graph.participantIds.length;
  const perm = Array.from({ length: n }, (_, i) => i);

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    shuffleInPlace(perm, rng);

    let valid = true;
    for (let u = 0; u < n; u++) {
      const v = perm[u]!;
      if (graph.forbidden[u]!.has(v)) {
        valid = false;
        break;
      }
      if (avoidTwoCycles && perm[v] === u) {
        valid = false;
        break;
      }
    }

    if (valid) {
      return { perm, attemptsUsed: attempt };
    }
  }

  return null;
}

/**
 * Non-uniform fallback solver using shuffled vertex ordering and shuffled
 * adjacency lists fed into Hopcroft–Karp.
 *
 * IMPORTANT: Guaranteed to return a valid matching whenever `checkGraphFeasibility`
 * succeeded, **NOT** guaranteed to sample uniformly across valid matchings.
 */
function generateFallbackMatching(graph: BipartiteGraph, rng: IntRng): number[] {
  const n = graph.participantIds.length;
  const giverOrder = Array.from({ length: n }, (_, i) => i);
  shuffleInPlace(giverOrder, rng);

  const remappedAdj: number[][] = giverOrder.map((originalU) => {
    const neighbors = [...graph.adjacency[originalU]!];
    shuffleInPlace(neighbors, rng);
    return neighbors;
  });

  const hk = runHopcroftKarp(remappedAdj);
  if (hk.matchingSize !== n) {
    throw new MatchingError(
      'INTERNAL_INVARIANT_VIOLATION',
      `Fallback solver produced incomplete matching (${hk.matchingSize}/${n}) on a feasible graph.`,
    );
  }

  const perm = new Array<number>(n);
  for (let remappedU = 0; remappedU < n; remappedU++) {
    const originalU = giverOrder[remappedU]!;
    perm[originalU] = hk.pairU[remappedU]!;
  }
  return perm;
}

/**
 * Generates Secret Santa assignments for the given participants and exclusions.
 *
 * Execution phases:
 * 1. Validate inputs and build the directed bipartite graph.
 * 2. Run decoupled exact feasibility check via Hopcroft–Karp; throw `INFEASIBLE`
 *    with diagnostic bottleneck if no valid matching exists.
 * 3. Attempt exact uniform sampling via CSPRNG Fisher–Yates rejection sampling.
 * 4. If the rejection budget is exhausted (e.g., dense/tight exclusions), fall
 *    back to the non-uniform randomized Hopcroft–Karp solver and label the
 *    result explicitly with `samplingMethod: 'fallback_non_uniform'`.
 * 5. Assert all hard invariants before returning.
 */
export function generateAssignments(input: MatchingInput, options: DrawOptions = {}): DrawResult {
  const maxRejectionAttempts = options.maxRejectionAttempts ?? DEFAULT_MAX_REJECTION_ATTEMPTS;
  const avoidTwoCycles = options.avoidTwoCycles ?? false;
  const rng = options.randomInt ?? defaultCryptoRandomInt;

  if (!Number.isInteger(maxRejectionAttempts) || maxRejectionAttempts < 0) {
    throw new MatchingError(
      'INVALID_INPUT',
      `maxRejectionAttempts must be a non-negative integer (received ${maxRejectionAttempts}).`,
    );
  }

  const graph = buildBipartiteGraph(input, options);
  const feasibility = checkGraphFeasibility(graph);
  if (!feasibility.feasible) {
    throw new MatchingError(
      feasibility.code ?? 'INFEASIBLE',
      feasibility.reason ?? 'No valid assignment exists for the given exclusions.',
      feasibility.bottleneck,
    );
  }

  const uniformAttempt = tryUniformRejectionSampling(
    graph,
    maxRejectionAttempts,
    avoidTwoCycles,
    rng,
  );
  if (uniformAttempt !== null) {
    const assignments = permToAssignments(graph, uniformAttempt.perm);
    verifyAssignments(graph, assignments);
    return {
      assignments,
      samplingMethod: 'uniform_rejection',
      attemptsUsed: uniformAttempt.attemptsUsed,
      hasTwoCycles: hasAnyTwoCycle(uniformAttempt.perm),
    };
  }

  // Note: If `avoidTwoCycles` was true and Tier 1 exhausted its budget, Tier 2
  // guarantees a valid matching (possibly containing 2-cycles) rather than failing
  // an otherwise feasible group. `hasTwoCycles` reports the exact outcome honestly.
  const fallbackPerm = generateFallbackMatching(graph, rng);
  const assignments = permToAssignments(graph, fallbackPerm);
  verifyAssignments(graph, assignments);

  return {
    assignments,
    samplingMethod: 'fallback_non_uniform',
    attemptsUsed: maxRejectionAttempts + 1,
    hasTwoCycles: hasAnyTwoCycle(fallbackPerm),
  };
}
