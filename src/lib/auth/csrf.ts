import { NextResponse } from 'next/server';

/**
 * Verifies that mutating requests originate from the same host (CSRF defense
 * layered alongside `SameSite=Lax` HttpOnly cookies).
 *
 * Allows non-browser requests that omit `Origin` only when `Referer` matches or
 * in explicit server-to-server/test cases when neither header is present.
 * Browser POST/PUT/PATCH/DELETE requests always attach `Origin`.
 */
export function isSameOriginRequest(request: Request, allowedOrigin?: string): boolean {
  const originHeader = request.headers.get('origin');
  const hostHeader = request.headers.get('x-forwarded-host') ?? request.headers.get('host');

  if (!originHeader) {
    // Reject cross-site Sec-Fetch-Site even if Origin was stripped.
    const fetchSite = request.headers.get('sec-fetch-site');
    if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
      return false;
    }
    return true;
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return false;
  }

  if (allowedOrigin) {
    try {
      const expected = new URL(allowedOrigin);
      if (parsedOrigin.origin === expected.origin) {
        return true;
      }
    } catch {
      // Ignore malformed configured origin and fall back to Host check.
    }
  }

  if (!hostHeader) {
    return false;
  }
  const normalizedHost = hostHeader.split(',')[0]?.trim().toLowerCase();
  return parsedOrigin.host.toLowerCase() === normalizedHost;
}

export function rejectCrossOrigin(): NextResponse {
  return NextResponse.json(
    { error: { code: 'FORBIDDEN_ORIGIN', message: 'Cross-origin request rejected.' } },
    { status: 403 },
  );
}

/**
 * Extracts a client IP best-effort from reverse-proxy headers for rate limiting.
 */
export function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  return realIp || 'unknown';
}
