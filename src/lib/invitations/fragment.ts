export const INVITE_TOKEN_MIN_LENGTH = 32;
export const INVITE_TOKEN_MAX_LENGTH = 128;
const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]+$/;

/**
 * Extracts a raw invitation token from `window.location.hash` (`#<token>`).
 * The fragment is never sent to the server; the client subsequently transmits
 * the token only in a POST JSON body. Returns null for missing, malformed, or
 * legacy path-style input.
 */
export function extractInviteTokenFromHash(hash: string): string | null {
  if (typeof hash !== 'string' || !hash.startsWith('#') || hash.length < 2) {
    return null;
  }
  const raw = hash.slice(1);
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (
    decoded.length < INVITE_TOKEN_MIN_LENGTH ||
    decoded.length > INVITE_TOKEN_MAX_LENGTH ||
    !INVITE_TOKEN_PATTERN.test(decoded)
  ) {
    return null;
  }
  return decoded;
}

/**
 * Removes the fragment from the current URL without adding a history entry,
 * so the raw token does not linger in the address bar or tab history.
 */
export function stripInviteFragmentFromUrl(): void {
  if (typeof window === 'undefined') return;
  const { pathname, search } = window.location;
  window.history.replaceState(null, '', `${pathname}${search}`);
}
