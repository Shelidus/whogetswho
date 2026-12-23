import { NextResponse } from 'next/server';
import { createRuntimeInviteDeliveryApi } from '@/lib/invitations/delivery-route-runtime';

type SendInviteRouteContext = {
  params: Promise<{ groupId: string; participantId: string }>;
};

export async function POST(request: Request, { params }: SendInviteRouteContext) {
  try {
    const { groupId, participantId } = await params;
    return await createRuntimeInviteDeliveryApi().send(request, groupId, participantId);
  } catch {
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' } },
      { status: 500, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }
}
