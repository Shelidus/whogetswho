export const EXCLUSION_DIRECTIONS = ['mutual', 'one_way'] as const;
export type ExclusionDirection = (typeof EXCLUSION_DIRECTIONS)[number];

/**
 * Canonical API exclusion rule.
 *
 * `mutual` means neither participant may draw the other; `one_way` means only
 * `giverId` may not draw `excludedId`.
 */
export interface ExclusionRule {
  giverId: string;
  excludedId: string;
  direction: ExclusionDirection;
}

/**
 * Directed persistence row for the `exclusions` table. The database column is
 * `excluded_receiver_id`; the public API deliberately uses `excludedId` instead.
 * `groupId` and `source` are supplied by the persistence layer.
 */
export interface DirectedExclusionRow {
  giverId: string;
  excludedReceiverId: string;
}

export type ExclusionIssueCode =
  | 'INVALID_PARTICIPANT_ID'
  | 'INVALID_DIRECTION'
  | 'SELF_EXCLUSION'
  | 'DUPLICATE_RULE'
  | 'OVERLAPPING_RULE'
  | 'DUPLICATE_DIRECTED_ROW';

export interface ExclusionIssue {
  code: ExclusionIssueCode;
  message: string;
  ruleIndex?: number;
  giverId?: string;
  excludedId?: string;
}

export class ExclusionMappingError extends Error {
  readonly code: ExclusionIssueCode;
  readonly ruleIndex?: number;
  readonly giverId?: string;
  readonly excludedId?: string;

  constructor(issue: ExclusionIssue) {
    super(issue.message);
    this.name = 'ExclusionMappingError';
    this.code = issue.code;
    this.ruleIndex = issue.ruleIndex;
    this.giverId = issue.giverId;
    this.excludedId = issue.excludedId;
  }
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareDirectedRows(a: DirectedExclusionRow, b: DirectedExclusionRow): number {
  return compareIds(a.giverId, b.giverId) || compareIds(a.excludedReceiverId, b.excludedReceiverId);
}

function compareRules(a: ExclusionRule, b: ExclusionRule): number {
  return (
    compareIds(a.giverId, b.giverId) ||
    compareIds(a.excludedId, b.excludedId) ||
    compareIds(a.direction, b.direction)
  );
}

function directedKey(giverId: string, excludedId: string): string {
  return `${giverId}\u0000${excludedId}`;
}

function canonicalPairKey(firstId: string, secondId: string): string {
  const [low, high] =
    compareIds(firstId, secondId) <= 0 ? [firstId, secondId] : [secondId, firstId];
  return directedKey(low, high);
}

/**
 * Validates canonical rules before mapping them to persistence rows.
 *
 * Duplicate rules (including reversed mutual pairs), mutual/one-way overlaps,
 * self-exclusions and malformed IDs are rejected rather than silently merged.
 * Two opposite one-way rules are valid distinct directed edges and are later
 * reconstructed as one mutual rule because the database stores only edges.
 */
export function validateExclusionRules(rules: readonly ExclusionRule[]): ExclusionIssue[] {
  const issues: ExclusionIssue[] = [];
  const seenRuleKeys = new Set<string>();
  const seenDirectedEdges = new Map<string, number>();

  rules.forEach((rule, ruleIndex) => {
    const giverId = typeof rule.giverId === 'string' ? rule.giverId.trim() : '';
    const excludedId = typeof rule.excludedId === 'string' ? rule.excludedId.trim() : '';
    const direction: string = rule.direction;

    if (!giverId || !excludedId) {
      issues.push({
        code: 'INVALID_PARTICIPANT_ID',
        message: 'Exclusion participant IDs must be non-empty.',
        ruleIndex,
        giverId,
        excludedId,
      });
      return;
    }
    if (direction !== 'mutual' && direction !== 'one_way') {
      issues.push({
        code: 'INVALID_DIRECTION',
        message: 'Exclusion direction must be mutual or one_way.',
        ruleIndex,
        giverId,
        excludedId,
      });
      return;
    }
    if (giverId === excludedId) {
      issues.push({
        code: 'SELF_EXCLUSION',
        message: 'A participant cannot exclude themselves.',
        ruleIndex,
        giverId,
        excludedId,
      });
      return;
    }

    const ruleKey =
      direction === 'mutual'
        ? `mutual\u0000${canonicalPairKey(giverId, excludedId)}`
        : `one_way\u0000${directedKey(giverId, excludedId)}`;
    if (seenRuleKeys.has(ruleKey)) {
      issues.push({
        code: 'DUPLICATE_RULE',
        message: 'Duplicate exclusion rule.',
        ruleIndex,
        giverId,
        excludedId,
      });
      return;
    }
    seenRuleKeys.add(ruleKey);

    const edges: Array<[string, string]> =
      direction === 'mutual'
        ? [
            [giverId, excludedId],
            [excludedId, giverId],
          ]
        : [[giverId, excludedId]];

    const conflictingRuleIndex = edges
      .map(([giver, excluded]) => seenDirectedEdges.get(directedKey(giver, excluded)))
      .find((index): index is number => index !== undefined);
    if (conflictingRuleIndex !== undefined) {
      issues.push({
        code: 'OVERLAPPING_RULE',
        message: 'Exclusion rule conflicts with another rule for the same pair.',
        ruleIndex,
        giverId,
        excludedId,
      });
      return;
    }

    for (const [giver, excluded] of edges) {
      seenDirectedEdges.set(directedKey(giver, excluded), ruleIndex);
    }
  });

  return issues;
}

function throwFirstIssue(issues: readonly ExclusionIssue[]): void {
  const first = issues[0];
  if (first) throw new ExclusionMappingError(first);
}

/**
 * Expands canonical rules into deduplicated directed database rows.
 * A mutual rule produces two rows; a one-way rule produces one row.
 */
export function expandExclusionRules(rules: readonly ExclusionRule[]): DirectedExclusionRow[] {
  throwFirstIssue(validateExclusionRules(rules));

  const rows = new Map<string, DirectedExclusionRow>();
  for (const rule of rules) {
    const giverId = rule.giverId.trim();
    const excludedId = rule.excludedId.trim();
    const edges: Array<[string, string]> =
      rule.direction === 'mutual'
        ? [
            [giverId, excludedId],
            [excludedId, giverId],
          ]
        : [[giverId, excludedId]];
    for (const [giver, excluded] of edges) {
      rows.set(directedKey(giver, excluded), {
        giverId: giver,
        excludedReceiverId: excluded,
      });
    }
  }

  return [...rows.values()].sort(compareDirectedRows);
}

/**
 * Reconstructs canonical API rules from directed persistence rows.
 * Reciprocal directed rows become one canonical mutual rule (ordered by ID);
 * an unpaired row becomes one one-way rule. Self-exclusions and duplicate rows
 * are rejected defensively even though database constraints also guard them.
 */
export function reconstructExclusionRules(rows: readonly DirectedExclusionRow[]): ExclusionRule[] {
  const seenRows = new Set<string>();
  const normalizedRows: Array<{ giverId: string; excludedReceiverId: string }> = [];

  rows.forEach((row) => {
    const giverId = typeof row.giverId === 'string' ? row.giverId.trim() : '';
    const excludedId =
      typeof row.excludedReceiverId === 'string' ? row.excludedReceiverId.trim() : '';
    if (!giverId || !excludedId) {
      throw new ExclusionMappingError({
        code: 'INVALID_PARTICIPANT_ID',
        message: 'Exclusion participant IDs must be non-empty.',
        giverId,
        excludedId,
      });
    }
    if (giverId === excludedId) {
      throw new ExclusionMappingError({
        code: 'SELF_EXCLUSION',
        message: 'A participant cannot exclude themselves.',
        giverId,
        excludedId,
      });
    }
    const key = directedKey(giverId, excludedId);
    if (seenRows.has(key)) {
      throw new ExclusionMappingError({
        code: 'DUPLICATE_DIRECTED_ROW',
        message: 'Duplicate directed exclusion row.',
        giverId,
        excludedId,
      });
    }
    seenRows.add(key);
    normalizedRows.push({ giverId, excludedReceiverId: excludedId });
  });

  const pairs = new Map<
    string,
    { low: string; high: string; lowToHigh: boolean; highToLow: boolean }
  >();
  for (const row of normalizedRows) {
    const giverId = row.giverId;
    const excludedId = row.excludedReceiverId;
    const low = compareIds(giverId, excludedId) <= 0 ? giverId : excludedId;
    const high = low === giverId ? excludedId : giverId;
    const key = directedKey(low, high);
    const entry = pairs.get(key) ?? { low, high, lowToHigh: false, highToLow: false };
    if (giverId === low) entry.lowToHigh = true;
    else entry.highToLow = true;
    pairs.set(key, entry);
  }

  const rules: ExclusionRule[] = [];
  for (const entry of pairs.values()) {
    if (entry.lowToHigh && entry.highToLow) {
      rules.push({ giverId: entry.low, excludedId: entry.high, direction: 'mutual' });
    } else if (entry.lowToHigh) {
      rules.push({ giverId: entry.low, excludedId: entry.high, direction: 'one_way' });
    } else {
      rules.push({ giverId: entry.high, excludedId: entry.low, direction: 'one_way' });
    }
  }

  return rules.sort(compareRules);
}

/**
 * Canonicalizes rules to the representation they will have after a database
 * round trip. In particular, reciprocal one-way rules become a mutual rule.
 */
export function canonicalizeExclusionRules(rules: readonly ExclusionRule[]): ExclusionRule[] {
  return reconstructExclusionRules(expandExclusionRules(rules));
}
