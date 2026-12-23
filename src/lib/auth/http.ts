import { NextResponse } from 'next/server';

/** Small cap for auth JSON payloads (email/code/purpose only). */
export const MAX_AUTH_REQUEST_BYTES = 4 * 1024;

export function authJsonResponse(body: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Cache-Control', 'private, no-store');
  return NextResponse.json(body, { ...init, headers });
}
