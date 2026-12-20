import { buildBipartiteGraph } from './graph';
import {
  type BipartiteGraph,
  type FeasibilityBottleneck,
  type FeasibilityResult,
  MatchingError,
  type MatchingInput,
  type MatchingOptions,
} from './types';

export interface HopcroftKarpResult {
  matchingSize: number;
  /** `pairU[u]` is the matched receiver index `v`, or `-1` if unmatched. */
  pairU: Int32Array;
  /** `pairV[v]` is the matched giver index `u`, or `-1` if unmatched. */
  pairV: Int32Array;
}

/**
 * Deterministic Hopcroft–Karp maximum bipartite matching in O(E * sqrt(V)).
 *
 * NOTE: This function is used strictly for **exact feasibility checking** (and
 * optionally as a non-uniform fallback solver). It MUST NOT be assumed to
 * produce uniformly random matchings even if adjacency lists are shuffled.
 */
export function runHopcroftKarp(adjacency: readonly (readonly number[])[]): HopcroftKarpResult {
  const n = adjacency.length;
  const pairU = new Int32Array(n).fill(-1);
  const pairV = new Int32Array(n).fill(-1);
  const dist = new Int32Array(n);
  const queue = new Int32Array(n);

  const bfs = (): boolean => {
    let head = 0;
    let tail = 0;
    let foundAugmentingPath = false;

    for (let u = 0; u < n; u++) {
      if (pairU[u] === -1) {
        dist[u] = 0;
        queue[tail++] = u;
      } else {
        dist[u] = -1;
      }
    }

    while (head < tail) {
      const u = queue[head++]!;
      const nextDist = dist[u]! + 1;
      const neighbors = adjacency[u]!;
      for (let i = 0; i < neighbors.length; i++) {
        const v = neighbors[i]!;
        const matchedU = pairV[v]!;
        if (matchedU === -1) {
          foundAugmentingPath = true;
        } else if (dist[matchedU] === -1) {
          dist[matchedU] = nextDist;
          queue[tail++] = matchedU;
        }
      }
    }

    return foundAugmentingPath;
  };

  const dfs = (u: number): boolean => {
    const neighbors = adjacency[u]!;
    const expectedNextDist = dist[u]! + 1;
    for (let i = 0; i < neighbors.length; i++) {
      const v = neighbors[i]!;
      const matchedU = pairV[v]!;
      if (matchedU === -1 || (dist[matchedU] === expectedNextDist && dfs(matchedU))) {
        pairU[u] = v;
        pairV[v] = u;
        return true;
      }
    }
    // Prune dead-end vertex for the rest of this phase.
    dist[u] = -1;
    return false;
  };

  let matchingSize = 0;
  while (bfs()) {
    for (let u = 0; u < n; u++) {
      if (pairU[u] === -1 && dfs(u)) {
        matchingSize++;
      }
    }
  }

  return { matchingSize, pairU, pairV };
}

/**
 * Extracts a Hall's Marriage Theorem witness (S ⊆ L with |N(S)| < |S|) from an
 * incomplete maximum matching produced by Hopcroft–Karp.
 */
function findHallWitness(graph: BipartiteGraph, hk: HopcroftKarpResult): FeasibilityBottleneck {
  const n = graph.participantIds.length;
  const visitedU = new Uint8Array(n);
  const visitedV = new Uint8Array(n);
  const queue: number[] = [];

  for (let u = 0; u < n; u++) {
    if (hk.pairU[u] === -1) {
      visitedU[u] = 1;
      queue.push(u);
    }
  }

  while (queue.length > 0) {
    const u = queue.shift()!;
    for (const v of graph.adjacency[u]!) {
      if (visitedV[v] === 0) {
        visitedV[v] = 1;
        const matchedU = hk.pairV[v]!;
        if (matchedU !== -1 && visitedU[matchedU] === 0) {
          visitedU[matchedU] = 1;
          queue.push(matchedU);
        }
      }
    }
  }

  const giverIds: string[] = [];
  const allowedReceiverIds: string[] = [];
  for (let u = 0; u < n; u++) {
    if (visitedU[u] === 1) giverIds.push(graph.participantIds[u]!);
  }
  for (let v = 0; v < n; v++) {
    if (visitedV[v] === 1) allowedReceiverIds.push(graph.participantIds[v]!);
  }

  return { giverIds, allowedReceiverIds };
}

/**
 * Checks feasibility directly on a pre-built bipartite graph using Hopcroft–Karp.
 */
export function checkGraphFeasibility(graph: BipartiteGraph): FeasibilityResult {
  const n = graph.participantIds.length;
  const hk = runHopcroftKarp(graph.adjacency);
  if (hk.matchingSize === n) {
    return {
      feasible: true,
      participantCount: n,
      maxMatchingSize: n,
    };
  }

  // Provide specific, actionable messages for trivial dead ends while still
  // reporting the exact Hopcroft–Karp maximum matching size.
  for (let u = 0; u < n; u++) {
    if (graph.adjacency[u]!.length === 0) {
      const id = graph.participantIds[u]!;
      return {
        feasible: false,
        participantCount: n,
        maxMatchingSize: hk.matchingSize,
        code: 'INFEASIBLE',
        reason: `Participant "${id}" has no allowed recipients remaining due to exclusions.`,
        bottleneck: { giverIds: [id], allowedReceiverIds: [] },
      };
    }
  }

  const hasIncoming = new Uint8Array(n);
  for (let u = 0; u < n; u++) {
    for (const v of graph.adjacency[u]!) {
      hasIncoming[v] = 1;
    }
  }
  for (let v = 0; v < n; v++) {
    if (hasIncoming[v] === 0) {
      const id = graph.participantIds[v]!;
      return {
        feasible: false,
        participantCount: n,
        maxMatchingSize: hk.matchingSize,
        code: 'INFEASIBLE',
        reason: `Participant "${id}" cannot be drawn by anyone due to exclusions.`,
        bottleneck: { giverIds: [], allowedReceiverIds: [] },
      };
    }
  }

  const witness = findHallWitness(graph, hk);
  return {
    feasible: false,
    participantCount: n,
    maxMatchingSize: hk.matchingSize,
    code: 'INFEASIBLE',
    reason: `Impossible exclusion combination: ${witness.giverIds.length} giver(s) can only be matched to ${witness.allowedReceiverIds.length} allowed recipient(s).`,
    bottleneck: witness,
  };
}

/**
 * Pure feasibility check decoupled from assignment generation and persistence.
 * Safe to invoke directly from UI exclusion editors and API validation routes.
 */
export function checkFeasibility(
  input: MatchingInput,
  options: MatchingOptions = {},
): FeasibilityResult {
  try {
    const graph = buildBipartiteGraph(input, options);
    return checkGraphFeasibility(graph);
  } catch (err) {
    if (err instanceof MatchingError) {
      return {
        feasible: false,
        participantCount: input.participantIds.length,
        maxMatchingSize: 0,
        code: err.code,
        reason: err.message,
        bottleneck: err.bottleneck,
      };
    }
    throw err;
  }
}
