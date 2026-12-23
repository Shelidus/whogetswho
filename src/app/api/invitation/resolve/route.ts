import { NextResponse } from 'next/server';
import { createRuntimeInvitationApi } from '@/lib/invitations/route-runtime';

export async function POST(request: Request) {
  try {
    return await createRuntimeInvitationApi().resolve(request);
  } catch {
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' } },
      { status: 500, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }
}
