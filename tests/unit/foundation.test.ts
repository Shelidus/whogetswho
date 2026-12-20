import { describe, expect, it } from 'vitest';
import { cn } from '@/lib/utils';
import { getEnv } from '@/lib/env';

describe('foundation helpers', () => {
  it('merges Tailwind class names cleanly', () => {
    expect(cn('px-2 py-1', 'px-4')).toBe('py-1 px-4');
  });

  it('rejects incomplete server env configuration', () => {
    expect(() => getEnv()).toThrow(/Invalid environment configuration/);
  });
});
