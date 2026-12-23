import { isIP } from 'node:net';
import { NextResponse } from 'next/server';

/**
 * Verifies that mutating requests originate from the same host (CSRF defense
 * layered alongside `SameSite=Lax` HttpOnly cookies).
 *
 * Browser requests must provide a matching Origin, or a same-origin Referer
 * when Origin is absent. Headerless non-browser clients and unit tests remain
 * supported; browser Fetch Metadata makes a missing origin fail closed.
 */
export function isSameOriginRequest(request: Request, allowedOrigin?: string): boolean {
  const originHeader = request.headers.get('origin');
  const expectedOrigin = getExpectedOrigin(request, allowedOrigin);
  if (!expectedOrigin) return false;

  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite !== null && fetchSite !== 'same-origin') return false;

  if (originHeader) {
    try {
      return new URL(originHeader).origin === expectedOrigin;
    } catch {
      return false;
    }
  }

  const referer = request.headers.get('referer');
  if (referer) {
    try {
      return new URL(referer).origin === expectedOrigin;
    } catch {
      return false;
    }
  }

  // Browser requests include Fetch Metadata; absence of all browser headers is
  // permitted for server-to-server clients and tests that cannot send Origin.
  return fetchSite === null;
}

function getExpectedOrigin(request: Request, allowedOrigin?: string): string | null {
  try {
    return new URL(allowedOrigin ?? request.url).origin;
  } catch {
    return null;
  }
}

export function rejectCrossOrigin(): NextResponse {
  return NextResponse.json(
    { error: { code: 'FORBIDDEN_ORIGIN', message: 'Cross-origin request rejected.' } },
    { status: 403, headers: { 'Cache-Control': 'private, no-store' } },
  );
}

/**
 * Extracts a client IP only when the deployment is configured with a known
 * number of trusted reverse proxies. Forwarded headers are client-controlled
 * unless the final trusted proxy overwrites/appends them as documented.
 */
export function getClientIp(request: Request, trustedProxyHops = 0): string {
  if (!Number.isInteger(trustedProxyHops) || trustedProxyHops <= 0) return 'unknown';

  const forwarded = request.headers.get('x-forwarded-for');
  if (!forwarded) return 'unknown';

  const chain = forwarded.split(',').map((part) => part.trim());
  const clientIndex = chain.length - trustedProxyHops;
  if (clientIndex < 0) return 'unknown';

  const candidate = chain[clientIndex];
  return candidate && isIP(candidate) !== 0 ? candidate : 'unknown';
}
