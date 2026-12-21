import { MIN_SIZE_FOR_EXCLUSIONS, MAX_GROUP_SIZE } from '@/lib/validation/schemas';
import type {
  ExclusionDirection,
  ExclusionMode,
  WizardExclusion,
  WizardParticipant,
  WizardState,
} from './state';

const MINIMUM_EXTRA_PARTICIPANT_SLOTS = 2; // organiser + two slots = three initial rows
const PARTICIPANT_SLOT_BATCH_SIZE = 3;

export function getOrganiser(state: Pick<WizardState, 'participants'>): WizardParticipant | null {
  return state.participants.find((participant) => participant.isOrganiser) ?? null;
}

export function getNonOrganiserParticipants(
  state: Pick<WizardState, 'participants'>,
): WizardParticipant[] {
  return state.participants.filter((participant) => !participant.isOrganiser);
}

/** Participants with a non-blank display name; blank input slots are ignored. */
export function getNamedParticipants(
  state: Pick<WizardState, 'participants'>,
): WizardParticipant[] {
  return state.participants.filter((participant) => participant.name.trim().length > 0);
}

/** Named participants who are actively drawing a name. */
export function getActiveDrawers(state: Pick<WizardState, 'participants'>): WizardParticipant[] {
  return getNamedParticipants(state).filter((participant) => participant.participatesInDraw);
}

export function getParticipantName(
  state: Pick<WizardState, 'participants'>,
  participantId: string,
): string {
  return (
    state.participants.find((participant) => participant.id === participantId)?.name.trim() ?? ''
  );
}

export function nextParticipantId(
  participants: readonly WizardParticipant[],
  preferredId = '',
): string {
  const used = new Set(participants.map((participant) => participant.id));
  if (preferredId && !used.has(preferredId)) return preferredId;
  for (let counter = 1; counter <= MAX_GROUP_SIZE + 10; counter += 1) {
    const candidate = `participant-${counter}`;
    if (!used.has(candidate)) return candidate;
  }
  return `participant-${Date.now()}`;
}

export function upsertOrganiser(
  participants: readonly WizardParticipant[],
  name: string,
  participatesInDraw: boolean,
): WizardParticipant[] {
  const organiserIndex = participants.findIndex((participant) => participant.isOrganiser);
  if (organiserIndex >= 0) {
    return participants.map((participant, index) =>
      index === organiserIndex ? { ...participant, name, participatesInDraw } : participant,
    );
  }
  const organiser: WizardParticipant = {
    id: nextParticipantId(participants, 'organiser'),
    name,
    email: null,
    participatesInDraw,
    isOrganiser: true,
  };
  return [organiser, ...participants];
}

export function appendBlankParticipantSlots(
  participants: readonly WizardParticipant[],
  count: number,
): WizardParticipant[] {
  const next = [...participants];
  for (let index = 0; index < count; index += 1) {
    next.push({
      id: nextParticipantId(next),
      name: '',
      email: null,
      participatesInDraw: true,
      isOrganiser: false,
    });
  }
  return next;
}

/** Adds the initial non-organiser slots needed on the participants step. */
export function prepareDraftForStep(state: WizardState, step: number): WizardState {
  if (step !== 1) return state;
  if (!getOrganiser(state)) return state;
  const nonOrganiserCount = state.participants.filter(
    (participant) => !participant.isOrganiser,
  ).length;
  if (nonOrganiserCount >= MINIMUM_EXTRA_PARTICIPANT_SLOTS) return state;
  const missing = MINIMUM_EXTRA_PARTICIPANT_SLOTS - nonOrganiserCount;
  return {
    ...state,
    participants: appendBlankParticipantSlots(state.participants, missing),
  };
}

/** Adds up to three blank participant slots, respecting the 500-row platform limit. */
export function addParticipantSlotBatch(state: WizardState): WizardState {
  const remaining = MAX_GROUP_SIZE - state.participants.length;
  const count = Math.min(PARTICIPANT_SLOT_BATCH_SIZE, Math.max(0, remaining));
  if (count === 0) return state;
  return {
    ...state,
    participants: appendBlankParticipantSlots(state.participants, count),
  };
}

/** Returns duplicate display names (case-insensitive) as a non-blocking UI warning. */
export function findDuplicateParticipantNames(
  participants: readonly WizardParticipant[],
): string[] {
  const counts = new Map<string, { display: string; count: number }>();
  for (const participant of participants) {
    const display = participant.name.trim();
    if (!display) continue;
    const key = display.toLocaleLowerCase();
    const existing = counts.get(key);
    if (existing) existing.count += 1;
    else counts.set(key, { display, count: 1 });
  }
  return [...counts.values()].filter((entry) => entry.count > 1).map((entry) => entry.display);
}

/** Names a giver cannot draw, honouring mutual rules in either stored direction. */
export function getExcludedTargets(
  exclusions: readonly WizardExclusion[],
  giverId: string,
): string[] {
  const targets = new Set<string>();
  for (const rule of exclusions) {
    if (rule.giverId === giverId && rule.excludedId !== giverId) {
      targets.add(rule.excludedId);
    } else if (
      rule.direction === 'mutual' &&
      rule.excludedId === giverId &&
      rule.giverId !== giverId
    ) {
      targets.add(rule.giverId);
    }
  }
  return [...targets];
}

/**
 * Replaces the targets selected for one giver. In mutual mode rules are kept as
 * single symmetric edges; in one-way mode only outgoing rules are replaced.
 */
export function setGiverExclusions(
  exclusions: readonly WizardExclusion[],
  giverId: string,
  targetIds: readonly string[],
  direction: ExclusionDirection,
): WizardExclusion[] {
  const targets = [...new Set(targetIds)].filter((targetId) => targetId !== giverId);
  const untouched =
    direction === 'mutual'
      ? exclusions.filter((rule) => rule.giverId !== giverId && rule.excludedId !== giverId)
      : exclusions.filter((rule) => rule.giverId !== giverId);
  return [
    ...untouched,
    ...targets.map<WizardExclusion>((excludedId) => ({
      giverId,
      excludedId,
      direction,
    })),
  ];
}

/** Converts existing rules while preserving the effective drawing restrictions. */
export function convertExclusionDirection(
  exclusions: readonly WizardExclusion[],
  direction: ExclusionDirection,
): WizardExclusion[] {
  if (direction === 'mutual') {
    const seen = new Set<string>();
    const result: WizardExclusion[] = [];
    for (const rule of exclusions) {
      if (rule.giverId === rule.excludedId) continue;
      const key = [rule.giverId, rule.excludedId].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({ giverId: rule.giverId, excludedId: rule.excludedId, direction: 'mutual' });
    }
    return result;
  }

  const seen = new Set<string>();
  const result: WizardExclusion[] = [];
  for (const rule of exclusions) {
    if (rule.giverId === rule.excludedId) continue;
    const pairs: Array<[string, string]> =
      rule.direction === 'mutual'
        ? [
            [rule.giverId, rule.excludedId],
            [rule.excludedId, rule.giverId],
          ]
        : [[rule.giverId, rule.excludedId]];
    for (const [giverId, excludedId] of pairs) {
      const key = `${giverId}|${excludedId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({ giverId, excludedId, direction: 'one_way' });
    }
  }
  return result;
}

/**
 * Removes exclusions that reference missing/inactive drawers or the wrong group
 * size, and clears rules whenever exclusions are switched off.
 */
export function normalizeWizardDraft(state: WizardState): WizardState {
  const activeIds = new Set(getActiveDrawers(state).map((participant) => participant.id));
  const seen = new Set<string>();
  let exclusions = state.exclusions.filter((rule) => {
    if (rule.giverId === rule.excludedId) return false;
    if (!activeIds.has(rule.giverId) || !activeIds.has(rule.excludedId)) return false;
    const key = `${rule.giverId}|${rule.excludedId}|${rule.direction}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  let exclusionMode: ExclusionMode = state.exclusionMode;
  let exclusionDirection: ExclusionDirection = state.exclusionDirection;

  if (
    state.groupType !== 'draw' ||
    activeIds.size < MIN_SIZE_FOR_EXCLUSIONS ||
    exclusionMode === 'none'
  ) {
    exclusions = [];
    if (state.groupType !== 'draw' || activeIds.size < MIN_SIZE_FOR_EXCLUSIONS) {
      exclusionMode = 'none';
    }
  } else if (exclusions.length > 0) {
    const hasMutual = exclusions.some((rule) => rule.direction === 'mutual');
    const hasOneWay = exclusions.some((rule) => rule.direction === 'one_way');
    if (hasOneWay && !hasMutual) exclusionDirection = 'one_way';
    else if (hasMutual && !hasOneWay) exclusionDirection = 'mutual';
  }

  if (
    exclusions === state.exclusions &&
    exclusionMode === state.exclusionMode &&
    exclusionDirection === state.exclusionDirection
  ) {
    return state;
  }

  return {
    ...state,
    exclusions,
    exclusionMode,
    exclusionDirection,
  };
}

export function applyWizardPatch(
  state: WizardState,
  values: Partial<Omit<WizardState, 'currentStep'>>,
): WizardState {
  return normalizeWizardDraft({ ...state, ...values });
}
