import { randomUUID } from 'node:crypto';
import { createInviteToken as defaultCreateInviteToken } from '@/lib/auth/tokens';
import { appOriginSchema } from '@/lib/env';
import { checkFeasibility } from '@/lib/matching/feasibility';
import { expandExclusionRules, type ExclusionRule } from '@/lib/validation/exclusions';
import type { GroupCompletionInput } from '@/lib/validation/schemas';
import type {
  CompleteGroupOptions,
  CompleteGroupOrganiser,
  GroupCompletionData,
  GroupCompletionOutcome,
  GroupCompletionStore,
} from './completion-types';

function assertTokenSecret(secret: string): void {
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('Invite token secret is not configured.');
  }
}

function buildInviteUrl(appOrigin: string, token: string): string {
  // Fragment URLs keep raw invite tokens out of server request paths and logs.
  const url = new URL('/i', appOrigin);
  url.hash = encodeURIComponent(token);
  return url.toString();
}

/**
 * Completes the wizard in one logical operation: pure feasibility validation
 * (before any token generation or persistence), server-side participant UUIDs,
 * hashed invitation tokens, client-ID to UUID mapping, and one atomic store
 * transaction. Feasibility failures return the M3-style diagnostics with no
 * tokens generated and no writes.
 */
export async function completeGroup(
  store: GroupCompletionStore,
  organiser: CompleteGroupOrganiser,
  data: GroupCompletionInput,
  options: CompleteGroupOptions,
): Promise<GroupCompletionOutcome> {
  if (data.type === 'draw') {
    const activeParticipantIds = data.participants
      .filter((participant) => participant.participatesInDraw)
      .map((participant) => participant.clientId);
    const feasibility = checkFeasibility({
      participantIds: activeParticipantIds,
      exclusions: data.exclusions,
    });
    if (!feasibility.feasible) {
      return { status: 'infeasible', result: feasibility };
    }
  }

  assertTokenSecret(options.inviteTokenSecret);
  const appOrigin = appOriginSchema.parse(options.appOrigin);
  const generateParticipantId = options.generateParticipantId ?? randomUUID;
  const generateInviteToken = options.createInviteToken ?? defaultCreateInviteToken;

  const participantIdByClientId = new Map<string, string>();
  for (const participant of data.participants) {
    participantIdByClientId.set(participant.clientId, generateParticipantId());
  }

  const generatedTokens = data.participants.map(() =>
    generateInviteToken(options.inviteTokenSecret),
  );

  const mappedRules: ExclusionRule[] = data.exclusions.map((rule) => {
    const giverId = participantIdByClientId.get(rule.giverId);
    const excludedId = participantIdByClientId.get(rule.excludedId);
    if (!giverId || !excludedId) {
      throw new Error('Exclusion rule references an unknown participant.');
    }
    return { giverId, excludedId, direction: rule.direction };
  });
  const expandedExclusions = expandExclusionRules(mappedRules);

  const completionData: GroupCompletionData = {
    type: data.type,
    title: data.title,
    occasion: data.occasion,
    eventDate: data.eventDate,
    budgetMinor: data.budgetMinor,
    currency: data.currency,
    message: data.description,
    excludeMode: data.excludeMode,
    participants: data.participants.map((participant, index) => ({
      clientId: participant.clientId,
      id: participantIdByClientId.get(participant.clientId)!,
      userId: participant.isOrganiser ? organiser.id : null,
      name: participant.name,
      email: participant.isOrganiser ? organiser.email : (participant.email ?? null),
      participatesInDraw: participant.participatesInDraw,
      isOrganiser: participant.isOrganiser,
      inviteTokenHash: generatedTokens[index]!.tokenHash,
    })),
    exclusions: expandedExclusions,
  };

  const result = await store.completeGroup(organiser.id, completionData);

  const inviteUrlByClientId = new Map<string, string>();
  data.participants.forEach((participant, index) => {
    inviteUrlByClientId.set(
      participant.clientId,
      buildInviteUrl(appOrigin, generatedTokens[index]!.token),
    );
  });

  return {
    status: 'completed',
    group: result.group,
    participants: result.participants.map((participant) => {
      const inviteUrl = inviteUrlByClientId.get(participant.clientId);
      if (!inviteUrl) {
        throw new Error('Completed participant is missing an invitation URL.');
      }
      return { ...participant, inviteUrl };
    }),
  };
}
