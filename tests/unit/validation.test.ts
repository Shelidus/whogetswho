import { describe, expect, it } from 'vitest';
import {
  capabilityTokenSchema,
  emailSchema,
  exclusionRuleSchema,
  groupCreateSchema,
  otpCodeSchema,
  safeHttpUrlSchema,
  wishlistItemInputSchema,
  zodFieldErrors,
} from '@/lib/validation/schemas';

describe('shared Zod validation schemas', () => {
  it('normalizes valid emails and rejects invalid formats', () => {
    expect(emailSchema.parse('  Alice.Test@Example.COM ')).toBe('alice.test@example.com');
    expect(emailSchema.safeParse('').success).toBe(false);
    expect(emailSchema.safeParse('not-an-email').success).toBe(false);
    expect(emailSchema.safeParse('a@b@c.com').success).toBe(false);
    expect(emailSchema.safeParse(`${'a'.repeat(65)}@example.com`).success).toBe(false);
  });

  it('enforces exact 6-digit numeric OTP codes', () => {
    expect(otpCodeSchema.parse('004219')).toBe('004219');
    expect(otpCodeSchema.safeParse('12345').success).toBe(false); // 5 digits rejected
    expect(otpCodeSchema.safeParse('1234567').success).toBe(false); // 7 digits rejected
    expect(otpCodeSchema.safeParse('12ab56').success).toBe(false);
  });

  it('validates 256-bit base64url capability tokens', () => {
    expect(capabilityTokenSchema.safeParse('a'.repeat(43)).success).toBe(true);
    expect(capabilityTokenSchema.safeParse('short').success).toBe(false);
    expect(capabilityTokenSchema.safeParse(`${'a'.repeat(42)}!`).success).toBe(false);
  });

  it('blocks dangerous URL schemes on wishlist items', () => {
    expect(safeHttpUrlSchema.safeParse('https://example.com/gift').success).toBe(true);
    expect(safeHttpUrlSchema.safeParse('http://example.com/gift').success).toBe(true);
    expect(safeHttpUrlSchema.safeParse('javascript:alert(1)').success).toBe(false);
    expect(safeHttpUrlSchema.safeParse('data:text/html,<script>').success).toBe(false);
    expect(
      wishlistItemInputSchema.safeParse({ title: 'Book', url: 'javascript:void(0)' }).success,
    ).toBe(false);
  });

  it('defaults exclusions to mutual and rejects self-exclusions', () => {
    expect(exclusionRuleSchema.parse({ giverId: 'p1', excludedId: 'p2' }).direction).toBe('mutual');
    expect(exclusionRuleSchema.safeParse({ giverId: 'p1', excludedId: 'p1' }).success).toBe(false);
  });

  it('enforces active drawer count and exclusion minimum on draw groups', () => {
    // 3 participants, organiser opts out -> only 2 active drawers -> rejected
    const optedOut = groupCreateSchema.safeParse({
      type: 'draw',
      title: 'Team Exchange',
      occasion: 'Secret Santa',
      participants: [
        { name: 'Org', participatesInDraw: false, isOrganiser: true },
        { name: 'Alice', participatesInDraw: true },
        { name: 'Bob', participatesInDraw: true },
      ],
    });
    expect(optedOut.success).toBe(false);
    if (!optedOut.success) {
      expect(zodFieldErrors(optedOut.error).participants).toBeDefined();
    }

    // 3 active drawers with exclusion -> rejected
    const smallExcl = groupCreateSchema.safeParse({
      type: 'draw',
      title: 'Small Group',
      occasion: 'Secret Santa',
      participants: [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
      exclusions: [{ giverId: 'A', excludedId: 'B' }],
    });
    expect(smallExcl.success).toBe(false);
    if (!smallExcl.success) {
      expect(zodFieldErrors(smallExcl.error).exclusions).toBeDefined();
    }

    // 4 active drawers with mutual exclusion -> valid
    const valid = groupCreateSchema.safeParse({
      type: 'draw',
      title: 'Office Secret Santa',
      occasion: 'Secret Santa',
      budgetMinor: 100000,
      currency: 'inr',
      participants: [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }],
      exclusions: [{ giverId: 'A', excludedId: 'B' }],
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.currency).toBe('INR');
      expect(valid.data.exclusions[0]?.direction).toBe('mutual');
    }
  });
});
