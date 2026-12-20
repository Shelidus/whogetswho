import { describe, expect, it } from 'vitest';
import { buildContentSecurityPolicy } from '@/lib/security/csp';

describe('Content Security Policy', () => {
  it('uses a per-response nonce and restrictive production directives', () => {
    const policy = buildContentSecurityPolicy('random-nonce', false);
    expect(policy).toContain("script-src 'self' 'nonce-random-nonce' 'strict-dynamic'");
    expect(policy).toContain("style-src 'self' 'nonce-random-nonce'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("base-uri 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain('upgrade-insecure-requests');
    expect(policy).not.toContain('unsafe-inline');
    expect(policy).not.toContain('unsafe-eval');
  });

  it('allows only development-time eval and local websocket connections in development', () => {
    const policy = buildContentSecurityPolicy('dev-nonce', true);
    expect(policy).toContain("script-src 'self' 'nonce-dev-nonce' 'strict-dynamic' 'unsafe-eval'");
    expect(policy).toContain("connect-src 'self' ws: wss:");
    expect(policy).not.toContain('upgrade-insecure-requests');
    expect(policy).not.toContain('unsafe-inline');
  });
});
