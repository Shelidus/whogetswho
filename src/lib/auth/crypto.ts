import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export type OtpPurpose = 'signin' | 'create_group';
export type TokenDomain = 'session' | 'invite' | 'open_join';

/**
 * Generates a cryptographically secure 6-digit zero-padded numeric OTP code.
 * Never log the returned value.
 */
export function generateOtpCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/**
 * Domain-separated HMAC-SHA256 hash for an OTP challenge.
 * Binding email + purpose prevents cross-user or cross-purpose replay.
 */
export function hashOtpCode(
  email: string,
  purpose: OtpPurpose,
  code: string,
  secret: string,
): string {
  const normalizedEmail = email.trim().toLowerCase();
  return createHmac('sha256', secret)
    .update(`otp:${purpose}:${normalizedEmail}:${code}`)
    .digest('hex');
}

/**
 * Generates a 256-bit (32-byte) cryptographically secure URL-safe capability token.
 * Store only the digest returned by `hashCapabilityToken`. Never log the raw token.
 */
export function generateCapabilityToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Domain-separated HMAC-SHA256 digest of a capability token (base64url or hex).
 * Using distinct domains prevents a session token from verifying as an invite token.
 */
export function hashCapabilityToken(domain: TokenDomain, token: string, secret: string): string {
  return createHmac('sha256', secret).update(`token:${domain}:${token}`).digest('hex');
}

/**
 * Constant-time comparison for equal-length hex digests.
 */
export function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0 || a.length % 2 !== 0) {
    return false;
  }
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}
