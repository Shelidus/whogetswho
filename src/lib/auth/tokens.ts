import { generateCapabilityToken, hashCapabilityToken, timingSafeHexEqual } from './crypto';

export interface GeneratedTokenPair {
  /** Raw 256-bit base64url token. Send once via email/URL; NEVER persist or log. */
  token: string;
  /** HMAC-SHA256 hex digest suitable for database storage. */
  tokenHash: string;
}

export function createInviteToken(secret: string): GeneratedTokenPair {
  const token = generateCapabilityToken();
  return {
    token,
    tokenHash: hashCapabilityToken('invite', token, secret),
  };
}

export function hashInviteToken(token: string, secret: string): string {
  return hashCapabilityToken('invite', token, secret);
}

export function createOpenJoinToken(secret: string): GeneratedTokenPair {
  const token = generateCapabilityToken();
  return {
    token,
    tokenHash: hashCapabilityToken('open_join', token, secret),
  };
}

export function hashOpenJoinToken(token: string, secret: string): string {
  return hashCapabilityToken('open_join', token, secret);
}

export function verifyCapabilityToken(
  domain: 'session' | 'invite' | 'open_join',
  rawToken: string,
  storedHash: string,
  secret: string,
): boolean {
  const computed = hashCapabilityToken(domain, rawToken, secret);
  return timingSafeHexEqual(computed, storedHash);
}
