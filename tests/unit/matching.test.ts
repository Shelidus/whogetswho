import { describe, expect, it } from 'vitest';
import {
  buildBipartiteGraph,
  checkFeasibility,
  type ExclusionRule,
  generateAssignments,
  MatchingError,
  verifyAssignments,
} from '@/lib/matching';

function makeIds(n: number): string[] {
  return Array.from({ length: n }, (_, i) => `p${i + 1}`);
}

/** Deterministic PRNG (Mulberry32) used ONLY to generate repeatable fuzz graphs in tests. */
function makeSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('input validation & graph construction', () => {
  it('rejects groups smaller than minGroupSize (default 3)', () => {
    for (const n of [0, 1, 2]) {
      const res = checkFeasibility({ participantIds: makeIds(n) });
      expect(res.feasible).toBe(false);
      expect(res.code).toBe('GROUP_TOO_SMALL');

      expect(() => generateAssignments({ participantIds: makeIds(n) })).toThrow(MatchingError);
    }
  });

  it('rejects groups larger than maxGroupSize (default 500)', () => {
    const res = checkFeasibility({ participantIds: makeIds(501) });
    expect(res.feasible).toBe(false);
    expect(res.code).toBe('GROUP_TOO_LARGE');
  });

  it('rejects empty or duplicate participant IDs', () => {
    expect(checkFeasibility({ participantIds: ['a', ' ', 'c'] }).code).toBe('INVALID_INPUT');
    expect(checkFeasibility({ participantIds: ['a', 'b', 'a'] }).code).toBe(
      'DUPLICATE_PARTICIPANT',
    );
  });

  it('rejects exclusions referencing unknown participants', () => {
    const res = checkFeasibility({
      participantIds: ['a', 'b', 'c', 'd'],
      exclusions: [{ giverId: 'a', excludedId: 'ghost' }],
    });
    expect(res.feasible).toBe(false);
    expect(res.code).toBe('UNKNOWN_PARTICIPANT');

    const res2 = checkFeasibility({
      participantIds: ['a', 'b', 'c', 'd'],
      exclusions: [{ giverId: 'ghost', excludedId: 'a' }],
    });
    expect(res2.feasible).toBe(false);
    expect(res2.code).toBe('UNKNOWN_PARTICIPANT');
  });

  it('ignores redundant self-exclusions even for n = 3', () => {
    const res = checkFeasibility({
      participantIds: ['a', 'b', 'c'],
      exclusions: [{ giverId: 'a', excludedId: 'a' }],
    });
    expect(res.feasible).toBe(true);
    expect(res.maxMatchingSize).toBe(3);
  });

  it('disallows non-trivial exclusions for n = 3 by default', () => {
    const res = checkFeasibility({
      participantIds: ['a', 'b', 'c'],
      exclusions: [{ giverId: 'a', excludedId: 'b', direction: 'mutual' }],
    });
    expect(res.feasible).toBe(false);
    expect(res.code).toBe('EXCLUSIONS_NOT_ALLOWED_FOR_GROUP_SIZE');
  });

  it('defaults exclusions to mutual and expands duplicate rules idempotently', () => {
    const graph = buildBipartiteGraph({
      participantIds: ['a', 'b', 'c', 'd'],
      exclusions: [
        { giverId: 'a', excludedId: 'b' },
        { giverId: 'b', excludedId: 'a', direction: 'mutual' },
      ],
    });
    expect(graph.effectiveExclusionCount).toBe(2);
    expect(graph.forbidden[0]!.has(1)).toBe(true);
    expect(graph.forbidden[1]!.has(0)).toBe(true);
  });

  it('respects one-way exclusion direction without blocking reverse pair', () => {
    const graph = buildBipartiteGraph({
      participantIds: ['a', 'b', 'c', 'd'],
      exclusions: [{ giverId: 'a', excludedId: 'b', direction: 'one_way' }],
    });
    expect(graph.effectiveExclusionCount).toBe(1);
    expect(graph.forbidden[0]!.has(1)).toBe(true);
    expect(graph.forbidden[1]!.has(0)).toBe(false);
  });

  it('rejects invalid maxRejectionAttempts', () => {
    expect(() =>
      generateAssignments({ participantIds: makeIds(4) }, { maxRejectionAttempts: -1 }),
    ).toThrow(MatchingError);
  });
});

describe('Hopcroft–Karp feasibility checking', () => {
  it('marks unconstrained groups from n=3 to n=10 as feasible', () => {
    for (let n = 3; n <= 10; n++) {
      const res = checkFeasibility({ participantIds: makeIds(n) });
      expect(res.feasible).toBe(true);
      expect(res.maxMatchingSize).toBe(n);
    }
  });

  it('handles two mutual couples in n=4 (feasible via cross-pairings)', () => {
    const res = checkFeasibility({
      participantIds: ['a', 'b', 'c', 'd'],
      exclusions: [
        { giverId: 'a', excludedId: 'b', direction: 'mutual' },
        { giverId: 'c', excludedId: 'd', direction: 'mutual' },
      ],
    });
    expect(res.feasible).toBe(true);
    expect(res.maxMatchingSize).toBe(4);
  });

  it('detects when a giver has no allowed recipients and reports exact maxMatchingSize', () => {
    const res = checkFeasibility({
      participantIds: ['a', 'b', 'c', 'd'],
      exclusions: [
        { giverId: 'a', excludedId: 'b', direction: 'one_way' },
        { giverId: 'a', excludedId: 'c', direction: 'one_way' },
        { giverId: 'a', excludedId: 'd', direction: 'one_way' },
      ],
    });
    expect(res.feasible).toBe(false);
    expect(res.code).toBe('INFEASIBLE');
    expect(res.maxMatchingSize).toBe(3);
    expect(res.reason).toContain('a');
  });

  it('detects when a participant cannot be drawn by anyone', () => {
    const res = checkFeasibility({
      participantIds: ['a', 'b', 'c', 'd'],
      exclusions: [
        { giverId: 'b', excludedId: 'a', direction: 'one_way' },
        { giverId: 'c', excludedId: 'a', direction: 'one_way' },
        { giverId: 'd', excludedId: 'a', direction: 'one_way' },
      ],
    });
    expect(res.feasible).toBe(false);
    expect(res.code).toBe('INFEASIBLE');
    expect(res.maxMatchingSize).toBe(3);
    expect(res.reason).toContain('a');
  });

  it('detects a Hall Marriage Theorem bottleneck and returns an exact witness', () => {
    // a, b, c can only give to d or e (3 givers -> 2 receivers).
    const exclusions: ExclusionRule[] = [];
    for (const g of ['a', 'b', 'c']) {
      for (const r of ['a', 'b', 'c']) {
        if (g !== r) exclusions.push({ giverId: g, excludedId: r, direction: 'one_way' });
      }
    }
    const res = checkFeasibility({
      participantIds: ['a', 'b', 'c', 'd', 'e'],
      exclusions,
    });
    expect(res.feasible).toBe(false);
    expect(res.code).toBe('INFEASIBLE');
    expect(res.maxMatchingSize).toBe(4);
    expect(res.bottleneck).toBeDefined();
    expect(res.bottleneck!.giverIds.length).toBeGreaterThan(
      res.bottleneck!.allowedReceiverIds.length,
    );
    expect(res.bottleneck!.allowedReceiverIds.sort()).toEqual(['d', 'e']);
    expect(res.bottleneck!.giverIds.sort()).toEqual(['a', 'b', 'c']);
  });

  it('distinguishes one-way feasibility from mutual infeasibility on n=3 (override option)', () => {
    const oneWay = checkFeasibility(
      {
        participantIds: ['a', 'b', 'c'],
        exclusions: [{ giverId: 'a', excludedId: 'b', direction: 'one_way' }],
      },
      { minSizeForExclusions: 3 },
    );
    expect(oneWay.feasible).toBe(true);

    // Blocking both a->b and b->a leaves c forced to draw both? Actually a->c, c->b, b->a is broken:
    // a->c, b->c collide on c -> infeasible!
    const mutual = checkFeasibility(
      {
        participantIds: ['a', 'b', 'c'],
        exclusions: [{ giverId: 'a', excludedId: 'b', direction: 'mutual' }],
      },
      { minSizeForExclusions: 3 },
    );
    expect(mutual.feasible).toBe(false);
    expect(mutual.code).toBe('INFEASIBLE');
  });
});

describe('assignment generation & invariants', () => {
  it('uses exact uniform rejection sampling for unconstrained groups', () => {
    const input = { participantIds: makeIds(8) };
    const result = generateAssignments(input);
    expect(result.samplingMethod).toBe('uniform_rejection');
    expect(result.attemptsUsed).toBeGreaterThanOrEqual(1);
    verifyAssignments(buildBipartiteGraph(input), result.assignments);
  });

  it('throws INFEASIBLE when exclusions prevent any valid draw', () => {
    const input: { participantIds: string[]; exclusions: ExclusionRule[] } = {
      participantIds: ['a', 'b', 'c', 'd'],
      exclusions: [
        { giverId: 'a', excludedId: 'b', direction: 'mutual' },
        { giverId: 'a', excludedId: 'c', direction: 'mutual' },
        { giverId: 'a', excludedId: 'd', direction: 'mutual' },
      ],
    };
    expect(() => generateAssignments(input)).toThrow(MatchingError);
    try {
      generateAssignments(input);
    } catch (err) {
      expect(err).toBeInstanceOf(MatchingError);
      expect((err as MatchingError).code).toBe('INFEASIBLE');
    }
  });

  it('falls back to non-uniform solver on a unique forced cycle and labels it honestly', () => {
    const n = 12;
    const ids = makeIds(n);
    const exclusions: ExclusionRule[] = [];
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i !== j && j !== (i + 1) % n) {
          exclusions.push({ giverId: ids[i]!, excludedId: ids[j]!, direction: 'one_way' });
        }
      }
    }

    const result = generateAssignments({ participantIds: ids, exclusions });
    expect(result.samplingMethod).toBe('fallback_non_uniform');
    expect(result.hasTwoCycles).toBe(false);
    verifyAssignments(buildBipartiteGraph({ participantIds: ids, exclusions }), result.assignments);

    // Every participant i must map strictly to (i + 1) % n.
    for (let i = 0; i < n; i++) {
      const pair = result.assignments.find((a) => a.giverId === ids[i]);
      expect(pair?.receiverId).toBe(ids[(i + 1) % n]);
    }
  });

  it('supports forcing fallback via maxRejectionAttempts: 0', () => {
    const input = { participantIds: makeIds(6) };
    const result = generateAssignments(input, { maxRejectionAttempts: 0 });
    expect(result.samplingMethod).toBe('fallback_non_uniform');
    verifyAssignments(buildBipartiteGraph(input), result.assignments);
  });

  it('avoids 2-cycles when requested and feasible', () => {
    const input = {
      participantIds: ['a', 'b', 'c', 'd'],
      exclusions: [
        { giverId: 'a', excludedId: 'b', direction: 'mutual' as const },
        { giverId: 'c', excludedId: 'd', direction: 'mutual' as const },
      ],
    };
    const result = generateAssignments(input, { avoidTwoCycles: true });
    expect(result.samplingMethod).toBe('uniform_rejection');
    expect(result.hasTwoCycles).toBe(false);
    verifyAssignments(buildBipartiteGraph(input), result.assignments);
  });

  it('still succeeds when avoidTwoCycles is impossible and reports hasTwoCycles accurately', () => {
    // Disjoint 2-cycles forced: {a,b} can only draw each other; {c,d} can only draw each other.
    const input = {
      participantIds: ['a', 'b', 'c', 'd'],
      exclusions: [
        { giverId: 'a', excludedId: 'c', direction: 'mutual' as const },
        { giverId: 'a', excludedId: 'd', direction: 'mutual' as const },
        { giverId: 'b', excludedId: 'c', direction: 'mutual' as const },
        { giverId: 'b', excludedId: 'd', direction: 'mutual' as const },
      ],
    };
    const result = generateAssignments(input, {
      avoidTwoCycles: true,
      maxRejectionAttempts: 50,
    });
    expect(result.samplingMethod).toBe('fallback_non_uniform');
    expect(result.hasTwoCycles).toBe(true);
    verifyAssignments(buildBipartiteGraph(input), result.assignments);
  });

  it('verifyAssignments rejects corrupted assignments', () => {
    const graph = buildBipartiteGraph({
      participantIds: ['a', 'b', 'c', 'd'],
      exclusions: [{ giverId: 'a', excludedId: 'b', direction: 'one_way' }],
    });

    // Self-assignment
    expect(() =>
      verifyAssignments(graph, [
        { giverId: 'a', receiverId: 'a' },
        { giverId: 'b', receiverId: 'c' },
        { giverId: 'c', receiverId: 'd' },
        { giverId: 'd', receiverId: 'b' },
      ]),
    ).toThrow(MatchingError);

    // Duplicate receiver
    expect(() =>
      verifyAssignments(graph, [
        { giverId: 'a', receiverId: 'c' },
        { giverId: 'b', receiverId: 'c' },
        { giverId: 'c', receiverId: 'd' },
        { giverId: 'd', receiverId: 'a' },
      ]),
    ).toThrow(MatchingError);

    // Violated exclusion
    expect(() =>
      verifyAssignments(graph, [
        { giverId: 'a', receiverId: 'b' },
        { giverId: 'b', receiverId: 'c' },
        { giverId: 'c', receiverId: 'd' },
        { giverId: 'd', receiverId: 'a' },
      ]),
    ).toThrow(MatchingError);
  });

  it('scales cleanly to maxGroupSize = 500', () => {
    const ids = makeIds(500);
    const exclusions: ExclusionRule[] = [];
    for (let i = 0; i < 500; i += 2) {
      exclusions.push({ giverId: ids[i]!, excludedId: ids[i + 1]!, direction: 'mutual' });
    }
    const start = performance.now();
    const feasibility = checkFeasibility({ participantIds: ids, exclusions });
    const result = generateAssignments({ participantIds: ids, exclusions });
    const elapsedMs = performance.now() - start;

    expect(feasibility.feasible).toBe(true);
    expect(result.assignments.length).toBe(500);
    expect(result.samplingMethod).toBe('uniform_rejection');
    verifyAssignments(buildBipartiteGraph({ participantIds: ids, exclusions }), result.assignments);
    expect(elapsedMs).toBeLessThan(2_000);
  });
});

describe('empirical uniformity sanity check (Tier 1 only)', () => {
  it('samples both derangements of n=3 near 50/50', () => {
    const input = { participantIds: ['a', 'b', 'c'] };
    const counts = new Map<string, number>();
    const trials = 4_000;

    for (let i = 0; i < trials; i++) {
      const res = generateAssignments(input);
      expect(res.samplingMethod).toBe('uniform_rejection');
      const key = res.assignments.map((a) => `${a.giverId}>${a.receiverId}`).join('|');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    expect(counts.size).toBe(2);
    for (const c of counts.values()) {
      expect(c).toBeGreaterThan(1_800);
      expect(c).toBeLessThan(2_200);
    }
  });

  it('samples all 9 derangements of n=4 without gross bias (chi-square check)', () => {
    const input = { participantIds: ['a', 'b', 'c', 'd'] };
    const counts = new Map<string, number>();
    const trials = 9_000;
    const expected = trials / 9;

    for (let i = 0; i < trials; i++) {
      const res = generateAssignments(input);
      expect(res.samplingMethod).toBe('uniform_rejection');
      const key = res.assignments.map((a) => `${a.giverId}>${a.receiverId}`).join('|');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    expect(counts.size).toBe(9);
    let chiSq = 0;
    for (const observed of counts.values()) {
      chiSq += (observed - expected) ** 2 / expected;
    }
    // Critical value for df=8 at p=0.0001 is ~29.9 (false-positive rate < 0.01%).
    expect(chiSq).toBeLessThan(30);
  });
});

describe('randomized property-based fuzz tests', () => {
  it('agrees with feasibility across 250 random mutual & one-way graphs', () => {
    const rng = makeSeededRng(20261219);

    for (let trial = 0; trial < 250; trial++) {
      const n = 4 + Math.floor(rng() * 22); // n in [4, 25]
      const participantIds = makeIds(n);
      const density = rng() * 0.65;
      const exclusions: ExclusionRule[] = [];

      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          if (rng() < density) {
            const direction = rng() < 0.65 ? 'mutual' : 'one_way';
            const swap = rng() < 0.5;
            exclusions.push({
              giverId: swap ? participantIds[j]! : participantIds[i]!,
              excludedId: swap ? participantIds[i]! : participantIds[j]!,
              direction,
            });
          }
        }
      }

      const input = { participantIds, exclusions };
      const feasibility = checkFeasibility(input);

      if (feasibility.feasible) {
        expect(feasibility.maxMatchingSize).toBe(n);
        const result = generateAssignments(input, { maxRejectionAttempts: 400 });
        verifyAssignments(buildBipartiteGraph(input), result.assignments);
      } else {
        expect(feasibility.maxMatchingSize).toBeLessThan(n);
        expect(() => generateAssignments(input, { maxRejectionAttempts: 50 })).toThrow(
          MatchingError,
        );
      }
    }
  });
});
