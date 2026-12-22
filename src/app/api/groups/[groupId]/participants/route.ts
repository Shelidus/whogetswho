import { createRuntimeParticipantApi } from '@/lib/participants/route-runtime';

type ParticipantsRouteContext = { params: Promise<{ groupId: string }> };

export async function GET(request: Request, { params }: ParticipantsRouteContext) {
  const { groupId } = await params;
  return createRuntimeParticipantApi().list(request, groupId);
}

export async function POST(request: Request, { params }: ParticipantsRouteContext) {
  const { groupId } = await params;
  return createRuntimeParticipantApi().create(request, groupId);
}
