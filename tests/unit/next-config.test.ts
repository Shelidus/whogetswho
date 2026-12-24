import { afterEach, describe, expect, it, vi } from 'vitest';
import nextConfig from '../../next.config';

describe('next.config security headers', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('includes Strict-Transport-Security only in production while preserving base headers', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const devRules = await nextConfig.headers?.();
    const devHeaders = devRules?.[0]?.headers ?? [];
    expect(devHeaders.some((h) => h.key === 'Strict-Transport-Security')).toBe(false);
    expect(devHeaders).toEqual(
      expect.arrayContaining([
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
      ]),
    );

    vi.stubEnv('NODE_ENV', 'production');
    const prodRules = await nextConfig.headers?.();
    const prodHeaders = prodRules?.[0]?.headers ?? [];
    expect(prodHeaders).toContainEqual({
      key: 'Strict-Transport-Security',
      value: 'max-age=31536000; includeSubDomains',
    });
  });
});
