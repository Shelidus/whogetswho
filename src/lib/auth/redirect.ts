export const DEFAULT_SIGNED_IN_PATH = '/dashboard';

/**
 * Accepts only a same-origin relative path for post-sign-in navigation.
 * Rejects absolute URLs, protocol-relative paths, backslashes, control
 * characters, API routes, and sign-in loops.
 */
export function getSafeNextPath(
  raw: string | null | undefined,
  fallback: string = DEFAULT_SIGNED_IN_PATH,
): string {
  if (typeof raw !== 'string') return fallback;
  const value = raw.trim();
  if (value.length === 0 || value.length > 2048) return fallback;
  if (!value.startsWith('/') || value.startsWith('//')) return fallback;
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return fallback;

  let parsed: URL;
  try {
    parsed = new URL(value, 'https://app.invalid');
  } catch {
    return fallback;
  }
  if (parsed.origin !== 'https://app.invalid' || parsed.username || parsed.password) {
    return fallback;
  }
  if (parsed.pathname === '/sign-in' || parsed.pathname.startsWith('/sign-in/')) {
    return fallback;
  }
  if (parsed.pathname === '/api' || parsed.pathname.startsWith('/api/')) {
    return fallback;
  }
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export function buildSignInPath(nextPath?: string | null): string {
  if (!nextPath) return '/sign-in';
  const safeNext = getSafeNextPath(nextPath);
  return `/sign-in?next=${encodeURIComponent(safeNext)}`;
}
