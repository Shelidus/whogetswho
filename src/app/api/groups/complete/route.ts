import { NextResponse } from 'next/server';
import { createRuntimeGroupCompletionApi } from '@/lib/groups/completion-route-runtime';

function runtimeInitializationErrorResponse() {
  return NextResponse.json(
    { error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' } },
    { status: 500, headers: { 'Cache-Control': 'private, no-store' } },
  );
}

export async function POST(request: Request) {
  try {
    return await createRuntimeGroupCompletionApi().complete(request);
  } catch {
    return runtimeInitializationErrorResponse();
  }
}
