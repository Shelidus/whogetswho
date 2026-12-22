import { createRuntimeParticipantApi } from '@/lib/participants/route-runtime';

type ParticipantRouteContext = { params: Promise<{ groupId: string; participantId: string }> };

export async function PATCH(request: Request, { params }: ParticipantRouteContext) {
  const { groupId, participantId } = await params;
  return createRuntimeParticipantApi().update(request, groupId, participantId);
}

export async function DELETE(request: Request, { params }: ParticipantRouteContext) {
  const { groupId, participantId } = await params;
  return createRuntimeParticipantApi().remove(request, groupId, participantId);
}
