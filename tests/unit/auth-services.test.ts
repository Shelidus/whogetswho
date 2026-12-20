import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { getClientIp, isSameOriginRequest } from '@/lib/auth/csrf';
import {
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_SECONDS,
  OTP_TTL_SECONDS,
  type OtpChallengeRecord,
  type OtpStore,
  requestEmailOtp,
  verifyEmailOtp,
} from '@/lib/auth/otp';
import { consumeRateLimit, type RateLimitStore } from '@/lib/auth/rate-limit';
import {
  buildSessionCookieOptions,
  createSessionForEmail,
  getSessionFromToken,
  readCookieFromHeader,
  revokeSessionToken,
  type SessionStore,
  type SessionUser,
} from '@/lib/auth/session';
import { ConsoleMailProvider, type EmailMessage, type MailProvider } from '@/lib/mail/provider';
import { dotStuff, extractAddress, sanitizeHeaderValue } from '@/lib/mail/smtp';

const OTP_SECRET = '1'.repeat(64);
const SESSION_SECRET = '2'.repeat(64);

function createMemoryRateLimitStore(): RateLimitStore {
  const map = new Map<string, { count: number; windowResetAt: Date }>();
  return {
    async increment(key, windowSeconds, now) {
      const existing = map.get(key);
      if (!existing || existing.windowResetAt.getTime() <= now.getTime()) {
        const next = { count: 1, windowResetAt: new Date(now.getTime() + windowSeconds * 1000) };
        map.set(key, next);
        return next;
      }
      existing.count += 1;
      return { ...existing };
    },
    async releaseOne(key, now) {
      const existing = map.get(key);
      if (existing && existing.windowResetAt > now) {
        existing.count = Math.max(0, existing.count - 1);
      }
    },
  };
}

function createMemoryOtpStore(): OtpStore {
  const records: OtpChallengeRecord[] = [];
  return {
    async getLatestChallenge(email, purpose) {
      const matching = records.filter(
        (r) => r.email === email && r.purpose === purpose && r.deliveryStatus === 'sent',
      );
      matching.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return matching[0] ? { ...matching[0] } : null;
    },
    async reserveChallenge({ email, purpose, codeHash, expiresAt, now }) {
      const previous = records
        .filter((r) => r.email === email && r.purpose === purpose)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
      if (
        previous &&
        previous.deliveryStatus !== 'failed' &&
        now.getTime() - previous.createdAt.getTime() < OTP_RESEND_COOLDOWN_SECONDS * 1000
      ) {
        return {
          cooldownSeconds: Math.max(
            1,
            Math.ceil(
              OTP_RESEND_COOLDOWN_SECONDS - (now.getTime() - previous.createdAt.getTime()) / 1000,
            ),
          ),
        };
      }
      const createdAt =
        previous && previous.createdAt.getTime() >= now.getTime()
          ? new Date(previous.createdAt.getTime() + 1)
          : now;
      const created: OtpChallengeRecord = {
        id: randomUUID(),
        email,
        purpose,
        codeHash,
        attempts: 0,
        deliveryStatus: 'pending',
        expiresAt,
        consumedAt: null,
        createdAt,
      };
      records.push(created);
      return { challenge: { ...created } };
    },
    async completeDelivery(id, now) {
      const current = records.find((r) => r.id === id);
      if (!current || current.deliveryStatus !== 'pending') return false;
      const latest = records
        .filter((r) => r.email === current.email && r.purpose === current.purpose)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
      if (latest?.id !== id) {
        current.deliveryStatus = 'failed';
        return false;
      }
      for (const r of records) {
        if (
          r.id !== id &&
          r.email === current.email &&
          r.purpose === current.purpose &&
          r.consumedAt === null
        ) {
          r.consumedAt = now;
        }
      }
      current.deliveryStatus = 'sent';
      return true;
    },
    async failDelivery(id) {
      const current = records.find((r) => r.id === id);
      if (current?.deliveryStatus === 'pending') current.deliveryStatus = 'failed';
    },
    async claimAttempt(id, maxAttempts, now) {
      const r = records.find((x) => x.id === id);
      if (
        !r ||
        r.deliveryStatus !== 'sent' ||
        r.consumedAt !== null ||
        r.expiresAt <= now ||
        r.attempts >= maxAttempts
      ) {
        return null;
      }
      r.attempts += 1;
      return { ...r };
    },
    async consumeChallenge(id, now) {
      const r = records.find((x) => x.id === id);
      if (!r || r.deliveryStatus !== 'sent' || r.consumedAt !== null || r.expiresAt <= now) {
        return false;
      }
      r.consumedAt = now;
      return true;
    },
  };
}

function createMemorySessionStore(): {
  store: SessionStore;
  storedHashes: Set<string>;
} {
  const users = new Map<string, SessionUser>();
  const sessions = new Map<string, { id: string; userId: string; expiresAt: Date }>();
  const storedHashes = new Set<string>();

  const store: SessionStore = {
    async upsertUserByEmail(email) {
      const normalized = email.trim().toLowerCase();
      let u = users.get(normalized);
      if (!u) {
        u = { id: randomUUID(), email: normalized, displayName: null, createdAt: new Date() };
        users.set(normalized, u);
      }
      return u;
    },
    async insertSession({ userId, tokenHash, expiresAt }) {
      const id = randomUUID();
      sessions.set(tokenHash, { id, userId, expiresAt });
      storedHashes.add(tokenHash);
      return { id, expiresAt };
    },
    async findValidSession(tokenHash, now) {
      const s = sessions.get(tokenHash);
      if (!s || s.expiresAt <= now) return null;
      const u = [...users.values()].find((x) => x.id === s.userId);
      if (!u) return null;
      return { sessionId: s.id, user: u, expiresAt: s.expiresAt };
    },
    async deleteByTokenHash(tokenHash) {
      sessions.delete(tokenHash);
    },
  };

  return { store, storedHashes };
}

function createCaptureMail(): { provider: MailProvider; sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return {
    sent,
    provider: {
      async send(msg) {
        sent.push(msg);
        return { id: `test-${sent.length}`, provider: 'console' };
      },
    },
  };
}

function extractCodeFromMail(msg: EmailMessage): string {
  const match = msg.text.match(/\b(\d{6})\b/);
  if (!match?.[1]) throw new Error('Expected 6-digit OTP code in email text');
  return match[1];
}

describe('OTP lifecycle security', () => {
  it('serializes concurrent OTP requests so only one message is sent during cooldown', async () => {
    const otpStore = createMemoryOtpStore();
    const rateLimitStore = createMemoryRateLimitStore();
    const mail = createCaptureMail();
    const t0 = new Date('2026-12-19T18:00:00Z');

    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        requestEmailOtp(
          { email: 'race@example.com', purpose: 'signin', clientIp: '9.8.7.6' },
          { otpStore, rateLimitStore, mailProvider: mail.provider, otpSecret: OTP_SECRET, now: t0 },
        ),
      ),
    );

    expect(results.filter((result) => result.status === 'sent')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'cooldown')).toHaveLength(3);
    expect(mail.sent).toHaveLength(1);
  });

  it('does not place unrelated users in a shared IP bucket when the client IP is unknown', async () => {
    const otpStore = createMemoryOtpStore();
    const rateLimitStore = createMemoryRateLimitStore();
    const mail = createCaptureMail();
    const now = new Date('2026-12-19T18:00:00Z');

    const results = await Promise.all(
      Array.from({ length: 21 }, (_, index) =>
        requestEmailOtp(
          { email: `user${index}@example.com`, purpose: 'signin', clientIp: 'unknown' },
          { otpStore, rateLimitStore, mailProvider: mail.provider, otpSecret: OTP_SECRET, now },
        ),
      ),
    );

    expect(results.every((result) => result.status === 'sent')).toBe(true);
    expect(mail.sent).toHaveLength(21);
  });

  it('marks failed delivery unusable and allows immediate retry without consuming email quota', async () => {
    const otpStore = createMemoryOtpStore();
    const rateLimitStore = createMemoryRateLimitStore();
    const now = new Date('2026-12-19T18:00:00Z');
    const failed = await requestEmailOtp(
      { email: 'retry@example.com', purpose: 'signin', clientIp: '1.1.1.1' },
      {
        otpStore,
        rateLimitStore,
        mailProvider: {
          async send() {
            throw new Error('provider failure must not leak');
          },
        },
        otpSecret: OTP_SECRET,
        now,
      },
    );
    expect(failed.status).toBe('delivery_failed');
    expect(await otpStore.getLatestChallenge('retry@example.com', 'signin')).toBeNull();

    const retried = await requestEmailOtp(
      { email: 'retry@example.com', purpose: 'signin', clientIp: '1.1.1.1' },
      {
        otpStore,
        rateLimitStore,
        mailProvider: createCaptureMail().provider,
        otpSecret: OTP_SECRET,
        now,
      },
    );
    expect(retried.status).toBe('sent');
  });

  it('issues 6-digit OTP, enforces resend cooldown, and rejects invalid/expired/replayed codes', async () => {
    const otpStore = createMemoryOtpStore();
    const rateLimitStore = createMemoryRateLimitStore();
    const mail = createCaptureMail();
    const t0 = new Date('2026-12-19T18:00:00Z');

    // Request OTP
    const req1 = await requestEmailOtp(
      { email: 'Alice@Example.com', purpose: 'signin', clientIp: '1.2.3.4' },
      { otpStore, rateLimitStore, mailProvider: mail.provider, otpSecret: OTP_SECRET, now: t0 },
    );
    expect(req1).toEqual({
      status: 'sent',
      cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
      expiresInSeconds: OTP_TTL_SECONDS,
    });
    expect(mail.sent).toHaveLength(1);
    const code1 = extractCodeFromMail(mail.sent[0]!);

    // Resend within cooldown window -> blocked
    const reqCooldown = await requestEmailOtp(
      { email: 'alice@example.com', purpose: 'signin', clientIp: '1.2.3.4' },
      {
        otpStore,
        rateLimitStore,
        mailProvider: mail.provider,
        otpSecret: OTP_SECRET,
        now: new Date(t0.getTime() + 15_000),
      },
    );
    expect(reqCooldown.status).toBe('cooldown');

    // Verify with wrong code -> invalid
    const bad = await verifyEmailOtp(
      {
        email: 'alice@example.com',
        purpose: 'signin',
        code: code1 === '000000' ? '111111' : '000000',
        clientIp: '1.2.3.4',
      },
      { otpStore, rateLimitStore, otpSecret: OTP_SECRET, now: new Date(t0.getTime() + 20_000) },
    );
    expect(bad.status).toBe('invalid');

    // Cross-purpose verification with valid code -> invalid
    const wrongPurpose = await verifyEmailOtp(
      { email: 'alice@example.com', purpose: 'create_group', code: code1, clientIp: '1.2.3.4' },
      { otpStore, rateLimitStore, otpSecret: OTP_SECRET, now: new Date(t0.getTime() + 21_000) },
    );
    expect(wrongPurpose.status).toBe('invalid');

    // Valid verification succeeds
    const ok = await verifyEmailOtp(
      { email: 'alice@example.com', purpose: 'signin', code: code1, clientIp: '1.2.3.4' },
      { otpStore, rateLimitStore, otpSecret: OTP_SECRET, now: new Date(t0.getTime() + 30_000) },
    );
    expect(ok).toEqual({ status: 'verified', email: 'alice@example.com', purpose: 'signin' });

    // Replay attempt with same valid code -> rejected
    const replay = await verifyEmailOtp(
      { email: 'alice@example.com', purpose: 'signin', code: code1, clientIp: '1.2.3.4' },
      { otpStore, rateLimitStore, otpSecret: OTP_SECRET, now: new Date(t0.getTime() + 31_000) },
    );
    expect(replay.status).toBe('replayed');

    // Resend after cooldown succeeds and invalidates old code behavior
    const t2 = new Date(t0.getTime() + 65_000);
    const req2 = await requestEmailOtp(
      { email: 'alice@example.com', purpose: 'signin', clientIp: '1.2.3.4' },
      { otpStore, rateLimitStore, mailProvider: mail.provider, otpSecret: OTP_SECRET, now: t2 },
    );
    expect(req2.status).toBe('sent');
    const code2 = extractCodeFromMail(mail.sent[1]!);

    // Expired at exactly 10 minutes
    const expired = await verifyEmailOtp(
      { email: 'alice@example.com', purpose: 'signin', code: code2, clientIp: '1.2.3.4' },
      {
        otpStore,
        rateLimitStore,
        otpSecret: OTP_SECRET,
        now: new Date(t2.getTime() + OTP_TTL_SECONDS * 1000),
      },
    );
    expect(expired.status).toBe('expired');
  });

  it('locks challenge after 5 failed attempts even if the real code is entered on attempt 6', async () => {
    const otpStore = createMemoryOtpStore();
    const rateLimitStore = createMemoryRateLimitStore();
    const mail = createCaptureMail();
    const t0 = new Date('2026-12-19T18:00:00Z');

    await requestEmailOtp(
      { email: 'bob@example.com', purpose: 'signin', clientIp: '5.5.5.5' },
      { otpStore, rateLimitStore, mailProvider: mail.provider, otpSecret: OTP_SECRET, now: t0 },
    );
    const realCode = extractCodeFromMail(mail.sent[0]!);
    const wrongCode = realCode === '999999' ? '888888' : '999999';

    for (let i = 1; i < OTP_MAX_ATTEMPTS; i++) {
      const res = await verifyEmailOtp(
        { email: 'bob@example.com', purpose: 'signin', code: wrongCode, clientIp: '5.5.5.5' },
        { otpStore, rateLimitStore, otpSecret: OTP_SECRET, now: new Date(t0.getTime() + i * 1000) },
      );
      expect(res.status).toBe('invalid');
    }

    const fifth = await verifyEmailOtp(
      { email: 'bob@example.com', purpose: 'signin', code: wrongCode, clientIp: '5.5.5.5' },
      { otpStore, rateLimitStore, otpSecret: OTP_SECRET, now: new Date(t0.getTime() + 6_000) },
    );
    expect(fifth.status).toBe('too_many_attempts');

    const sixthReal = await verifyEmailOtp(
      { email: 'bob@example.com', purpose: 'signin', code: realCode, clientIp: '5.5.5.5' },
      { otpStore, rateLimitStore, otpSecret: OTP_SECRET, now: new Date(t0.getTime() + 7_000) },
    );
    expect(sixthReal.status).toBe('too_many_attempts');
  });

  it('enforces atomic rate limits and resets after the window elapses', async () => {
    const store = createMemoryRateLimitStore();
    const t0 = new Date('2026-12-19T18:00:00Z');

    const r1 = await consumeRateLimit({ key: 'k', limit: 2, windowSeconds: 60 }, store, t0);
    const r2 = await consumeRateLimit({ key: 'k', limit: 2, windowSeconds: 60 }, store, t0);
    const r3 = await consumeRateLimit({ key: 'k', limit: 2, windowSeconds: 60 }, store, t0);
    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(false);
    expect(r3.retryAfterSeconds).toBe(60);

    const afterWindow = await consumeRateLimit(
      { key: 'k', limit: 2, windowSeconds: 60 },
      store,
      new Date(t0.getTime() + 60_000),
    );
    expect(afterWindow.allowed).toBe(true);
    expect(afterWindow.count).toBe(1);
  });
});

describe('DB-backed sessions & cookies', () => {
  it('stores only hashed tokens, checks expiry, and revokes on logout', async () => {
    const { store, storedHashes } = createMemorySessionStore();
    const t0 = new Date('2026-12-19T18:00:00Z');

    const created = await createSessionForEmail('Org@Example.com', {
      store,
      sessionSecret: SESSION_SECRET,
      now: t0,
    });
    expect(storedHashes.has(created.rawToken)).toBe(false);
    expect(storedHashes.size).toBe(1);

    const found = await getSessionFromToken(created.rawToken, {
      store,
      sessionSecret: SESSION_SECRET,
      now: new Date(t0.getTime() + 1_000),
    });
    expect(found?.user.email).toBe('org@example.com');

    // Tampered token fails
    expect(
      await getSessionFromToken(`${created.rawToken.slice(0, -1)}X`, {
        store,
        sessionSecret: SESSION_SECRET,
        now: t0,
      }),
    ).toBeNull();

    // Expired token fails
    expect(
      await getSessionFromToken(created.rawToken, {
        store,
        sessionSecret: SESSION_SECRET,
        now: new Date(created.expiresAt.getTime() + 1),
      }),
    ).toBeNull();

    // Revoke works
    await revokeSessionToken(created.rawToken, { store, sessionSecret: SESSION_SECRET });
    expect(
      await getSessionFromToken(created.rawToken, {
        store,
        sessionSecret: SESSION_SECRET,
        now: t0,
      }),
    ).toBeNull();

    // Cookie flags
    const prodCookie = buildSessionCookieOptions(created.expiresAt, true);
    expect(prodCookie.httpOnly).toBe(true);
    expect(prodCookie.secure).toBe(true);
    expect(prodCookie.sameSite).toBe('lax');
    expect(readCookieFromHeader('foo=bar; ss_session=abc%3D123; x=1', 'ss_session')).toBe(
      'abc=123',
    );
  });
});

describe('CSRF, SMTP hardening, and zero-secret logging', () => {
  it('requires matching Origin or same-origin Referer for browser mutations', () => {
    const same = new Request('https://app.example.com/api/auth/otp/request', {
      method: 'POST',
      headers: { host: 'app.example.com', origin: 'https://app.example.com' },
    });
    expect(isSameOriginRequest(same, 'https://app.example.com')).toBe(true);

    const evil = new Request('https://app.example.com/api/auth/otp/request', {
      method: 'POST',
      headers: { host: 'app.example.com', origin: 'https://evil.example.com' },
    });
    expect(isSameOriginRequest(evil, 'https://app.example.com')).toBe(false);

    const missingOrigin = new Request('https://app.example.com/api/auth/logout', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    expect(isSameOriginRequest(missingOrigin, 'https://app.example.com')).toBe(false);

    const sameOriginReferer = new Request('https://app.example.com/api/auth/logout', {
      method: 'POST',
      headers: { referer: 'https://app.example.com/sign-in', 'sec-fetch-site': 'same-origin' },
    });
    expect(isSameOriginRequest(sameOriginReferer, 'https://app.example.com')).toBe(true);

    const invalidOrigin = new Request('https://app.example.com/api/auth/logout', {
      method: 'POST',
      headers: { origin: 'null' },
    });
    expect(isSameOriginRequest(invalidOrigin, 'https://app.example.com')).toBe(false);

    const crossOriginReferer = new Request('https://app.example.com/api/auth/logout', {
      method: 'POST',
      headers: { referer: 'https://evil.example.com/form', 'sec-fetch-site': 'same-origin' },
    });
    expect(isSameOriginRequest(crossOriginReferer, 'https://app.example.com')).toBe(false);

    const crossSiteFetch = new Request('https://app.example.com/api/auth/logout', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(isSameOriginRequest(crossSiteFetch, 'https://app.example.com')).toBe(false);

    // Headerless server clients and unit-test requests remain supported.
    expect(
      isSameOriginRequest(new Request('https://app.example.com/api/auth/logout', { method: 'POST' })),
    ).toBe(true);
  });

  it('ignores client-supplied IP headers unless trusted proxies are configured', () => {
    const spoofed = new Request('https://app.example.com/api/auth/otp/request', {
      headers: {
        'x-forwarded-for': '203.0.113.77',
        'x-real-ip': '203.0.113.88',
      },
    });
    expect(getClientIp(spoofed)).toBe('unknown');
    expect(getClientIp(spoofed, 0)).toBe('unknown');

    const missing = new Request('https://app.example.com/api/auth/otp/request');
    expect(getClientIp(missing, 1)).toBe('unknown');
    expect(getClientIp(spoofed, -1)).toBe('unknown');
    expect(getClientIp(spoofed, 1.5)).toBe('unknown');
  });

  it('selects the address before the configured trusted proxy hops', () => {
    const directProxy = new Request('https://app.example.com/api/auth/otp/request', {
      headers: { 'x-forwarded-for': '198.51.100.24' },
    });
    expect(getClientIp(directProxy, 1)).toBe('198.51.100.24');

    // A spoofed leftmost value is not selected when the trusted proxy appends
    // the actual client address to the chain.
    const chained = new Request('https://app.example.com/api/auth/otp/request', {
      headers: { 'x-forwarded-for': '203.0.113.77, 198.51.100.24' },
    });
    expect(getClientIp(chained, 1)).toBe('198.51.100.24');

    const doubleProxied = new Request('https://app.example.com/api/auth/otp/request', {
      headers: { 'x-forwarded-for': '203.0.113.77, 198.51.100.24, 10.0.0.4' },
    });
    expect(getClientIp(doubleProxied, 2)).toBe('198.51.100.24');

    const malformed = new Request('https://app.example.com/api/auth/otp/request', {
      headers: { 'x-forwarded-for': 'not-an-ip' },
    });
    expect(getClientIp(malformed, 1)).toBe('unknown');
  });

  it('sanitizes SMTP headers and dot-stuffs lines safely', () => {
    expect(sanitizeHeaderValue('Hello\r\nBcc: attacker@evil.com')).toBe(
      'Hello Bcc: attacker@evil.com',
    );
    expect(extractAddress('Secret Santa <noreply@example.com>')).toBe('noreply@example.com');
    expect(() => extractAddress('invalid-address')).toThrow();
    expect(dotStuff('.hidden\nnormal\n..two')).toBe('..hidden\r\nnormal\r\n...two');
  });

  it('ConsoleMailProvider never logs OTP codes or token secrets', async () => {
    const spy = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      const provider = new ConsoleMailProvider();
      await provider.send({
        to: 'user@example.com',
        subject: 'Verification code',
        text: 'Secret OTP is 654321 and invite token is tok_super_secret',
        html: '<p>654321</p>',
      });
      const logged = JSON.stringify(spy.mock.calls);
      expect(logged).not.toContain('654321');
      expect(logged).not.toContain('tok_super_secret');
      expect(logged).toContain('bodyRedacted');
    } finally {
      spy.mockRestore();
    }
  });
});
