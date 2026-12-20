import { describe, expect, it } from 'vitest';
import {
  generateCapabilityToken,
  generateOtpCode,
  hashCapabilityToken,
  hashOtpCode,
  timingSafeHexEqual,
} from '@/lib/auth/crypto';
import { createInviteToken, createOpenJoinToken, verifyCapabilityToken } from '@/lib/auth/tokens';

const TEST_SECRET = 'a'.repeat(64);
const OTHER_SECRET = 'b'.repeat(64);

describe('auth crypto & capability tokens', () => {
  it('generates zero-padded 6-digit OTP codes', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateOtpCode();
      expect(code).toMatch(/^\d{6}$/);
    }
  });

  it('domain-separates OTP HMAC hashes by email, purpose, and secret', () => {
    const h1 = hashOtpCode('alice@example.com', 'signin', '123456', TEST_SECRET);
    const h2 = hashOtpCode('ALICE@example.com', 'signin', '123456', TEST_SECRET);
    const hPurpose = hashOtpCode('alice@example.com', 'create_group', '123456', TEST_SECRET);
    const hEmail = hashOtpCode('bob@example.com', 'signin', '123456', TEST_SECRET);
    const hSecret = hashOtpCode('alice@example.com', 'signin', '123456', OTHER_SECRET);

    expect(h1).toBe(h2);
    expect(h1).not.toBe(hPurpose);
    expect(h1).not.toBe(hEmail);
    expect(h1).not.toBe(hSecret);
    expect(h1).toHaveLength(64);
  });

  it('generates unique 256-bit (43-char base64url) capability tokens', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const token = generateCapabilityToken();
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(seen.has(token)).toBe(false);
      seen.add(token);
    }
  });

  it('domain-separates invite, open_join, and session token digests', () => {
    const raw = generateCapabilityToken();
    const sessionHash = hashCapabilityToken('session', raw, TEST_SECRET);
    const inviteHash = hashCapabilityToken('invite', raw, TEST_SECRET);
    const openJoinHash = hashCapabilityToken('open_join', raw, TEST_SECRET);

    expect(sessionHash).not.toBe(inviteHash);
    expect(inviteHash).not.toBe(openJoinHash);
    expect(sessionHash).not.toBe(openJoinHash);

    expect(verifyCapabilityToken('invite', raw, inviteHash, TEST_SECRET)).toBe(true);
    expect(verifyCapabilityToken('session', raw, inviteHash, TEST_SECRET)).toBe(false);
    expect(verifyCapabilityToken('invite', raw, inviteHash, OTHER_SECRET)).toBe(false);
  });

  it('createInviteToken and createOpenJoinToken never equal their stored hashes', () => {
    const inv = createInviteToken(TEST_SECRET);
    const join = createOpenJoinToken(TEST_SECRET);
    expect(inv.token).not.toBe(inv.tokenHash);
    expect(join.token).not.toBe(join.tokenHash);
    expect(verifyCapabilityToken('invite', inv.token, inv.tokenHash, TEST_SECRET)).toBe(true);
    expect(verifyCapabilityToken('open_join', join.token, join.tokenHash, TEST_SECRET)).toBe(true);
  });

  it('timingSafeHexEqual handles equal, unequal, empty, and malformed inputs', () => {
    const h = hashOtpCode('a@b.com', 'signin', '000001', TEST_SECRET);
    expect(timingSafeHexEqual(h, h)).toBe(true);
    expect(timingSafeHexEqual(h, `${h.slice(0, -1)}${h.endsWith('0') ? '1' : '0'}`)).toBe(false);
    expect(timingSafeHexEqual('', '')).toBe(false);
    expect(timingSafeHexEqual('abc', 'abc')).toBe(false);
    expect(timingSafeHexEqual(h, h.slice(0, 10))).toBe(false);
  });
});
