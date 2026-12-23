import { NextResponse } from 'next/server';
import { createRuntimeGroupDrawApi } from '@/lib/groups/draw-route-runtime';

function runtimeInitializationErrorResponse() {
  return NextResponse.json(
    { error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' } },
    { status: 500, headers: { 'Cache-Control': 'private, no-store' } },
  );
}

type GroupDrawRouteContext = { params: Promise<{ groupId: string }> };

export async function POST(request: Request, { params }: GroupDrawRouteContext) {
  try {
    const { groupId } = await params;
    return await createRuntimeGroupDrawApi().draw(request, groupId);
  } catch {
    return runtimeInitializationErrorResponse();
  }
}
