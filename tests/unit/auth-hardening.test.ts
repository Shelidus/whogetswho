import { describe, expect, it, vi } from 'vitest';
import { rejectCrossOrigin } from '@/lib/auth/csrf';
import { authJsonResponse, MAX_AUTH_REQUEST_BYTES } from '@/lib/auth/http';
import { buildSignInPath, DEFAULT_SIGNED_IN_PATH, getSafeNextPath } from '@/lib/auth/redirect';
import {
  createSessionForEmail,
  readCookieFromHeader,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  type SessionStore,
  type SessionUser,
} from '@/lib/auth/session';
import { GET as meGET } from '@/app/api/auth/me/route';

describe('cookie parsing hardening', () => {
  it('decodes valid session cookies and ignores unrelated cookies', () => {
    const header = `theme=dark; ${SESSION_COOKIE_NAME}=abc%2Fdef%3D; other=1`;
    expect(readCookieFromHeader(header, SESSION_COOKIE_NAME)).toBe('abc/def=');
  });

  it('treats missing, empty, and malformed percent-encoded cookie values as absent', () => {
    expect(readCookieFromHeader(null, SESSION_COOKIE_NAME)).toBeNull();
    expect(readCookieFromHeader(`${SESSION_COOKIE_NAME}=`, SESSION_COOKIE_NAME)).toBeNull();
    expect(readCookieFromHeader(`${SESSION_COOKIE_NAME}=   `, SESSION_COOKIE_NAME)).toBeNull();
    expect(readCookieFromHeader(`${SESSION_COOKIE_NAME}=%E0%A4%A`, SESSION_COOKIE_NAME)).toBeNull();
    expect(readCookieFromHeader(`${SESSION_COOKIE_NAME}=%`, SESSION_COOKIE_NAME)).toBeNull();
    expect(readCookieFromHeader('other=value', SESSION_COOKIE_NAME)).toBeNull();
    expect(readCookieFromHeader('malformed-without-equals', SESSION_COOKIE_NAME)).toBeNull();
  });

  it('lets /api/auth/me treat malformed cookies as signed out with no-store headers', async () => {
    const response = await meGET(
      new Request('https://planner.example.test/api/auth/me', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=%E0%A4%A` },
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ user: null });
  });
});

describe('auth HTTP response hardening', () => {
  it('marks auth JSON responses and cross-origin rejections as private, no-store', async () => {
    const authResponse = authJsonResponse({ user: null }, { status: 200 });
    expect(authResponse.headers.get('cache-control')).toBe('private, no-store');
    expect(MAX_AUTH_REQUEST_BYTES).toBe(4 * 1024);

    const rejected = rejectCrossOrigin();
    expect(rejected.status).toBe(403);
    expect(rejected.headers.get('cache-control')).toBe('private, no-store');
    expect((await rejected.json()).error.code).toBe('FORBIDDEN_ORIGIN');
  });
});

describe('fixed 30-day session lifetime', () => {
  it('creates sessions with an absolute 30-day expiry and no rolling extension', async () => {
    const inserted: Array<{ userId: string; tokenHash: string; expiresAt: Date }> = [];
    const user: SessionUser = {
      id: '10000000-0000-4000-8000-000000000001',
      email: 'organiser@example.com',
      displayName: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    const store: SessionStore = {
      async upsertUserByEmail() {
        return user;
      },
      async insertSession(params) {
        inserted.push(params);
        return { id: 'session-id', expiresAt: params.expiresAt };
      },
      async findValidSession() {
        return null;
      },
      async deleteByTokenHash() {},
    };
    const now = new Date('2026-12-23T12:00:00.000Z');
    const result = await createSessionForEmail('organiser@example.com', {
      store,
      sessionSecret: 's'.repeat(64),
      now,
    });

    expect(SESSION_TTL_SECONDS).toBe(30 * 24 * 60 * 60);
    expect(result.expiresAt.getTime() - now.getTime()).toBe(30 * 24 * 60 * 60 * 1000);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]?.expiresAt.toISOString()).toBe('2027-01-22T12:00:00.000Z');
    // Only the hash is persisted; the raw token is returned once to the route.
    expect(inserted[0]?.tokenHash).not.toBe(result.rawToken);
    expect(inserted[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('safe post-sign-in redirects', () => {
  it('accepts same-origin relative paths including query and fragment', () => {
    expect(getSafeNextPath('/dashboard')).toBe('/dashboard');
    expect(getSafeNextPath('/groups/abc?tab=exclusions#rules')).toBe(
      '/groups/abc?tab=exclusions#rules',
    );
    expect(getSafeNextPath('/')).toBe('/');
    expect(DEFAULT_SIGNED_IN_PATH).toBe('/dashboard');
  });

  it.each([
    'https://evil.example/steal',
    'http://evil.example',
    '//evil.example/path',
    '/\\evil.example',
    'javascript:alert(1)',
    'dashboard',
    '',
    '/sign-in',
    '/sign-in?next=/dashboard',
    '/sign-in/extra',
    '/api/groups',
    '/api',
    '/ok\nLocation: https://evil.example',
    '/ok\r\nSet-Cookie: x=1',
    '/ok\u0000',
    `/${'a'.repeat(2100)}`,
  ])('rejects unsafe redirect target %j', (unsafe) => {
    expect(getSafeNextPath(unsafe)).toBe(DEFAULT_SIGNED_IN_PATH);
  });

  it('falls back for missing next values and encodes safe next paths into sign-in URLs', () => {
    expect(getSafeNextPath(undefined)).toBe('/dashboard');
    expect(buildSignInPath()).toBe('/sign-in');
    expect(buildSignInPath('')).toBe('/sign-in');
    expect(buildSignInPath('/groups/abc?tab=draw')).toBe(
      `/sign-in?next=${encodeURIComponent('/groups/abc?tab=draw')}`,
    );
    expect(buildSignInPath('https://evil.example')).toBe(
      `/sign-in?next=${encodeURIComponent('/dashboard')}`,
    );
  });
});

describe('auth route initialization safety', () => {
  it('never exposes internal details through authJsonResponse', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = authJsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' } },
      { status: 500 },
    );
    const text = await response.text();
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(text).not.toContain('DATABASE_URL');
    errorSpy.mockRestore();
  });
});
