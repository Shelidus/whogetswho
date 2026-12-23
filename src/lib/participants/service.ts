import { createInviteToken } from '@/lib/auth/tokens';
import { appOriginSchema } from '@/lib/env';
import {
  ParticipantServiceError,
  type ParticipantRecord,
  type ParticipantStore,
  type ParticipantUpdateData,
} from './types';

export interface ParticipantTokenOptions {
  inviteTokenSecret: string;
  appOrigin: string;
}

export interface AddParticipantInput {
  name: string;
  email?: string | null;
  participatesInDraw: boolean;
}

function assertTokenSecret(secret: string): void {
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('Invite token secret is not configured.');
  }
}

function resolveAppOrigin(appOrigin: string): string {
  return appOriginSchema.parse(appOrigin);
}

export function buildInviteUrl(appOrigin: string, token: string): string {
  // Invitation tokens live in the URL fragment so they are never sent to the
  // server in path/query access logs. Client code reads the fragment and sends
  // the token only in a POST JSON body.
  const url = new URL('/i', appOrigin);
  url.hash = encodeURIComponent(token);
  return url.toString();
}

export async function listParticipants(
  store: ParticipantStore,
  groupId: string,
  organiserUserId: string,
): Promise<ParticipantRecord[]> {
  const result = await store.listParticipants(groupId, organiserUserId);
  if (result.status === 'group_not_found') {
    throw new ParticipantServiceError('GROUP_NOT_FOUND', 'Group not found.');
  }
  return result.participants;
}

export async function addParticipant(
  store: ParticipantStore,
  groupId: string,
  organiserUserId: string,
  input: AddParticipantInput,
  options: ParticipantTokenOptions,
): Promise<{ participant: ParticipantRecord; inviteUrl: string }> {
  assertTokenSecret(options.inviteTokenSecret);
  const appOrigin = resolveAppOrigin(options.appOrigin);
  const generated = createInviteToken(options.inviteTokenSecret);
  const result = await store.createParticipant(groupId, organiserUserId, {
    name: input.name,
    email: input.email ?? null,
    participatesInDraw: input.participatesInDraw,
    inviteTokenHash: generated.tokenHash,
  });

  switch (result.status) {
    case 'created':
      return {
        participant: result.participant,
        inviteUrl: buildInviteUrl(appOrigin, generated.token),
      };
    case 'group_not_found':
      throw new ParticipantServiceError('GROUP_NOT_FOUND', 'Group not found.');
    case 'group_not_editable':
      throw new ParticipantServiceError(
        'GROUP_NOT_EDITABLE',
        'Participants can only be added while the group is in draft or open status.',
      );
    case 'duplicate_name':
      throw new ParticipantServiceError(
        'VALIDATION_ERROR',
        'Please correct the participant details and try again.',
        { name: ['Participant names must be unique.'] },
      );
    case 'limit_reached':
      throw new ParticipantServiceError(
        'VALIDATION_ERROR',
        'Please correct the participant details and try again.',
        { participants: ['A group can have at most 500 participants.'] },
      );
  }
}

export async function updateParticipant(
  store: ParticipantStore,
  groupId: string,
  organiserUserId: string,
  participantId: string,
  data: ParticipantUpdateData,
): Promise<ParticipantRecord> {
  const result = await store.updateParticipant(groupId, organiserUserId, participantId, data);
  switch (result.status) {
    case 'updated':
      return result.participant;
    case 'group_not_found':
      throw new ParticipantServiceError('GROUP_NOT_FOUND', 'Group not found.');
    case 'group_not_editable':
      throw new ParticipantServiceError(
        'GROUP_NOT_EDITABLE',
        'Participants can only be updated while the group is in draft or open status.',
      );
    case 'participant_not_found':
      throw new ParticipantServiceError('PARTICIPANT_NOT_FOUND', 'Participant not found.');
    case 'duplicate_name':
      throw new ParticipantServiceError(
        'VALIDATION_ERROR',
        'Please correct the participant details and try again.',
        { name: ['Participant names must be unique.'] },
      );
  }
}

export async function removeParticipant(
  store: ParticipantStore,
  groupId: string,
  organiserUserId: string,
  participantId: string,
): Promise<void> {
  const result = await store.deleteParticipant(groupId, organiserUserId, participantId);
  switch (result.status) {
    case 'deleted':
      return;
    case 'group_not_found':
      throw new ParticipantServiceError('GROUP_NOT_FOUND', 'Group not found.');
    case 'group_not_editable':
      throw new ParticipantServiceError(
        'GROUP_NOT_EDITABLE',
        'Participants can only be removed while the group is in draft or open status.',
      );
    case 'participant_not_found':
      throw new ParticipantServiceError('PARTICIPANT_NOT_FOUND', 'Participant not found.');
    case 'organiser_protected':
      throw new ParticipantServiceError(
        'PARTICIPANT_ORGANISER_PROTECTED',
        'The organiser participant cannot be removed.',
      );
    case 'has_assignments':
      throw new ParticipantServiceError(
        'PARTICIPANT_HAS_ASSIGNMENTS',
        'Participants with draw assignments cannot be removed.',
      );
  }
}

export async function rotateParticipantToken(
  store: ParticipantStore,
  groupId: string,
  organiserUserId: string,
  participantId: string,
  options: ParticipantTokenOptions,
): Promise<{ inviteUrl: string }> {
  assertTokenSecret(options.inviteTokenSecret);
  const appOrigin = resolveAppOrigin(options.appOrigin);
  const generated = createInviteToken(options.inviteTokenSecret);
  const result = await store.rotateParticipantToken(
    groupId,
    organiserUserId,
    participantId,
    generated.tokenHash,
  );

  switch (result.status) {
    case 'rotated':
      return { inviteUrl: buildInviteUrl(appOrigin, generated.token) };
    case 'group_not_found':
      throw new ParticipantServiceError('GROUP_NOT_FOUND', 'Group not found.');
    case 'group_not_editable':
      throw new ParticipantServiceError(
        'GROUP_NOT_EDITABLE',
        'Archived groups cannot be modified.',
      );
    case 'participant_not_found':
      throw new ParticipantServiceError('PARTICIPANT_NOT_FOUND', 'Participant not found.');
  }
}
