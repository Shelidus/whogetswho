import { describe, expect, it } from 'vitest';
import { cn } from '@/lib/utils';
import { appOriginSchema, getEnv } from '@/lib/env';

describe('foundation helpers', () => {
  it('merges Tailwind class names cleanly', () => {
    expect(cn('px-2 py-1', 'px-4')).toBe('py-1 px-4');
  });

  it('rejects incomplete server env configuration', () => {
    expect(() => getEnv()).toThrow(/Invalid environment configuration/);
  });

  it('accepts only canonical HTTP(S) application origins', () => {
    expect(appOriginSchema.parse('http://localhost:3000')).toBe('http://localhost:3000');
    expect(appOriginSchema.parse(' https://planner.example.test/ ')).toBe(
      'https://planner.example.test',
    );
    expect(appOriginSchema.parse('HTTPS://EXAMPLE.COM:443')).toBe('https://example.com');

    for (const invalid of [
      'not-a-url',
      'ftp://planner.example.test',
      'javascript:alert(1)',
      'https://user:pass@planner.example.test',
      'https://planner.example.test/app',
      'https://planner.example.test/?campaign=1',
      'https://planner.example.test/#fragment',
    ]) {
      expect(appOriginSchema.safeParse(invalid).success, invalid).toBe(false);
    }
  });
});
