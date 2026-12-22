import { createRuntimeParticipantApi } from '@/lib/participants/route-runtime';

type ParticipantTokenRouteContext = {
  params: Promise<{ groupId: string; participantId: string }>;
};

export async function POST(request: Request, { params }: ParticipantTokenRouteContext) {
  const { groupId, participantId } = await params;
  return createRuntimeParticipantApi().rotateToken(request, groupId, participantId);
}
