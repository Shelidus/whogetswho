import {
  formatInrMinor,
  formatIsoDateLong,
  getDefaultInvitationMessage,
  getDefaultGroupName,
  findEventPreset,
  getMessageSubject,
} from './catalog';
import { getActiveDrawers, getNamedParticipants, getOrganiser } from './model';
import type { WizardState } from './state';

export interface WizardEventPatchValues {
  occasion?: string;
  groupName?: string;
}

/**
 * Applies event/name edits while keeping the default invitation message in sync
 * only while the message is still untouched (empty or equal to the old default).
 */
export function buildEventPatch(
  state: WizardState,
  values: WizardEventPatchValues,
): Pick<WizardState, 'occasion' | 'groupName' | 'invitationMessage'> {
  const occasion = values.occasion ?? state.occasion;
  const groupName =
    values.groupName ??
    (values.occasion !== undefined
      ? (() => {
          const event = findEventPreset(values.occasion);
          return event ? getDefaultGroupName(event) : state.groupName;
        })()
      : state.groupName);

  const oldDefault = getDefaultInvitationMessage(
    getMessageSubject(state.occasion, state.groupName),
  );
  const nextDefault = getDefaultInvitationMessage(getMessageSubject(occasion, groupName));
  const messageIsUntouched =
    state.invitationMessage.trim().length === 0 || state.invitationMessage === oldDefault;

  return {
    occasion,
    groupName,
    invitationMessage: messageIsUntouched ? nextDefault : state.invitationMessage,
  };
}

export function selectEventOccasion(
  state: WizardState,
  occasion: string,
): Pick<WizardState, 'occasion' | 'groupName' | 'invitationMessage'> {
  const event = findEventPreset(occasion);
  return buildEventPatch(state, {
    occasion,
    groupName: event ? getDefaultGroupName(event) : state.groupName,
  });
}

export function selectGroupName(
  state: WizardState,
  groupName: string,
): Pick<WizardState, 'groupName' | 'invitationMessage'> {
  const next = buildEventPatch(state, { groupName });
  return { groupName: next.groupName, invitationMessage: next.invitationMessage };
}

export interface ReviewExclusionEntry {
  giverId: string;
  giverName: string;
  direction: 'mutual' | 'one_way';
  targetNames: string[];
}

export interface WizardReview {
  organiser: {
    name: string;
    isDrawing: boolean;
    statusLabel: string;
  };
  participants: Array<{
    id: string;
    name: string;
    isOrganiser: boolean;
    isDrawing: boolean;
  }>;
  activeDrawerCount: number;
  exclusions: {
    modeLabel: string;
    entries: ReviewExclusionEntry[];
    hasRules: boolean;
  };
  event: {
    occasion: string;
    groupName: string;
  };
  date: {
    value: string | null;
    label: string;
  };
  budget: {
    value: number | null;
    label: string;
  };
  message: string;
  email: string;
}

export function buildWizardReview(state: WizardState): WizardReview {
  const organiser = getOrganiser(state);
  const named = getNamedParticipants(state);
  const activeDrawers = getActiveDrawers(state);
  const activeIds = new Set(activeDrawers.map((participant) => participant.id));
  const namesById = new Map(named.map((participant) => [participant.id, participant.name.trim()]));

  const entries: ReviewExclusionEntry[] = [];
  if (state.exclusionMode === 'manual' && activeDrawers.length >= 4) {
    const byGiver = new Map<string, { direction: 'mutual' | 'one_way'; targets: string[] }>();
    for (const rule of state.exclusions) {
      if (
        rule.giverId === rule.excludedId ||
        !activeIds.has(rule.giverId) ||
        !activeIds.has(rule.excludedId)
      ) {
        continue;
      }
      const current = byGiver.get(rule.giverId);
      if (current) {
        if (!current.targets.includes(rule.excludedId)) current.targets.push(rule.excludedId);
      } else {
        byGiver.set(rule.giverId, { direction: rule.direction, targets: [rule.excludedId] });
      }
    }
    for (const participant of activeDrawers) {
      const group = byGiver.get(participant.id);
      if (!group) continue;
      entries.push({
        giverId: participant.id,
        giverName: namesById.get(participant.id) ?? participant.name,
        direction: group.direction,
        targetNames: group.targets
          .map((id) => namesById.get(id) ?? 'Unknown participant')
          .sort((a, b) => a.localeCompare(b)),
      });
    }
  }

  const manualMode = state.exclusionMode === 'manual' && activeDrawers.length >= 4;
  return {
    organiser: {
      name: organiser?.name.trim() ?? '',
      isDrawing: organiser?.participatesInDraw ?? false,
      statusLabel: organiser?.participatesInDraw ? 'Included in the draw' : "Isn't drawing a name",
    },
    participants: named.map((participant) => ({
      id: participant.id,
      name: participant.name.trim(),
      isOrganiser: participant.isOrganiser,
      isDrawing: participant.participatesInDraw,
    })),
    activeDrawerCount: activeDrawers.length,
    exclusions: {
      modeLabel: manualMode ? 'Set exclusions' : 'Do not set exclusions',
      entries,
      hasRules: entries.length > 0,
    },
    event: {
      occasion: state.occasion.trim(),
      groupName: state.groupName.trim(),
    },
    date: {
      value: state.eventDate,
      label: state.eventDate ? formatIsoDateLong(state.eventDate) : 'Not selected',
    },
    budget: {
      value: state.budgetMinor,
      label: state.budgetMinor !== null ? formatInrMinor(state.budgetMinor) : 'Not selected',
    },
    message: state.invitationMessage,
    email: state.organiserEmail.trim().toLowerCase(),
  };
}
