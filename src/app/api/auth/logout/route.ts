import { NextResponse } from 'next/server';
import { isSameOriginRequest, rejectCrossOrigin } from '@/lib/auth/csrf';
import {
  buildExpiredSessionCookieOptions,
  createDrizzleSessionStore,
  readCookieFromHeader,
  revokeSessionToken,
  SESSION_COOKIE_NAME,
} from '@/lib/auth/session';
import { getEnv } from '@/lib/env';

export async function POST(request: Request) {
  const env = getEnv();
  if (!isSameOriginRequest(request, env.NEXT_PUBLIC_APP_URL)) {
    return rejectCrossOrigin();
  }

  let rawToken: string | null;
  try {
    rawToken = readCookieFromHeader(request.headers.get('cookie'), SESSION_COOKIE_NAME);
  } catch {
    rawToken = null;
  }
  if (rawToken) {
    await revokeSessionToken(rawToken, {
      store: createDrizzleSessionStore(),
      sessionSecret: env.SESSION_SECRET,
    });
  }

  const response = new NextResponse(null, {
    status: 204,
    headers: { 'Cache-Control': 'private, no-store' },
  });
  response.cookies.set(buildExpiredSessionCookieOptions(env.NODE_ENV === 'production'));
  return response;
}
