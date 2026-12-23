import type { FeasibilityBottleneckInfo } from '@/lib/api-client';
import type {
  ConsoleExcludeMode,
  ConsoleExclusionDraftRule,
  ConsoleExclusionRule,
  ConsoleParticipant,
} from './types';

export type ManagedConsoleExcludeMode = 'none' | 'manual';

export function toDraftExclusionRules(
  rules: readonly ConsoleExclusionRule[],
): ConsoleExclusionDraftRule[] {
  return rules.map((rule, index) => ({
    key: `saved-${index}`,
    giverId: rule.giverId,
    excludedId: rule.excludedId,
    direction: rule.direction,
  }));
}

export function makeDraftExclusionRule(
  key: string,
  rule?: Partial<ConsoleExclusionRule>,
): ConsoleExclusionDraftRule {
  return {
    key,
    giverId: rule?.giverId ?? '',
    excludedId: rule?.excludedId ?? '',
    direction: rule?.direction === 'one_way' ? 'one_way' : 'mutual',
  };
}

export function countActiveDrawers(participants: readonly ConsoleParticipant[]): number {
  return participants.filter((participant) => participant.participatesInDraw).length;
}

export type BuildExclusionsPayloadResult =
  | {
      ok: true;
      payload: {
        excludeMode: ManagedConsoleExcludeMode;
        rules: ConsoleExclusionRule[];
      };
    }
  | { ok: false; message: string };

/**
 * Validates local draft rules before sending them to the exclusions endpoint.
 * Canonical overlap/feasibility validation remains server-authoritative.
 */
export function buildExclusionsPayload(
  mode: ManagedConsoleExcludeMode,
  rules: readonly ConsoleExclusionDraftRule[],
): BuildExclusionsPayloadResult {
  if (mode === 'none') {
    return { ok: true, payload: { excludeMode: 'none', rules: [] } };
  }

  const payloadRules: ConsoleExclusionRule[] = [];
  const seenPairs = new Set<string>();
  for (const rule of rules) {
    if (!rule.giverId || !rule.excludedId) {
      return {
        ok: false,
        message: 'Choose both participants for every exclusion rule, or remove the incomplete rule.',
      };
    }
    if (rule.giverId === rule.excludedId) {
      return { ok: false, message: 'A participant cannot be excluded from drawing themselves.' };
    }
    const direction = rule.direction === 'one_way' ? 'one_way' : 'mutual';
    const pairKey = `${rule.giverId}:${rule.excludedId}:${direction}`;
    if (seenPairs.has(pairKey)) {
      return { ok: false, message: 'Each exclusion rule must be unique.' };
    }
    seenPairs.add(pairKey);
    payloadRules.push({
      giverId: rule.giverId,
      excludedId: rule.excludedId,
      direction,
    });
  }

  return { ok: true, payload: { excludeMode: 'manual', rules: payloadRules } };
}

export function normalizeManagedExcludeMode(mode: ConsoleExcludeMode): ManagedConsoleExcludeMode {
  return mode === 'manual' ? 'manual' : 'none';
}

/**
 * Turns a feasibility bottleneck (raw participant IDs, no assignments) into a
 * human-readable explanation for organiser screens.
 */
export function describeFeasibilityBottleneck(
  bottleneck: FeasibilityBottleneckInfo | undefined,
  participants: readonly Pick<ConsoleParticipant, 'id' | 'name'>[],
): string | null {
  if (!bottleneck) return null;
  const nameById = new Map(
    participants.map((participant) => [participant.id.toLowerCase(), participant.name]),
  );
  const resolveNames = (ids: readonly string[]): string[] =>
    ids.map((id) => nameById.get(id.toLowerCase()) ?? 'A participant');
  const givers = resolveNames(bottleneck.giverIds);
  const receivers = resolveNames(bottleneck.allowedReceiverIds);

  if (givers.length === 0) {
    return 'Some participants could not be drawn by anyone under these exclusions.';
  }
  if (receivers.length === 0) {
    if (givers.length === 1) {
      return `${givers[0]} would have no one left to draw under these exclusions.`;
    }
    return `${givers.join(', ')} would have no one left to draw under these exclusions.`;
  }
  return `With these exclusions, ${givers.join(', ')} can only draw from ${receivers.join(', ')}. There are not enough allowed recipients for a fair draw.`;
}
