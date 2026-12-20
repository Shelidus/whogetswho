import { z } from 'zod';

// ---------------------------------------------------------------------------
// Constants aligned with clean-room domain model
// ---------------------------------------------------------------------------
export const MIN_GROUP_SIZE = 3;
export const MAX_GROUP_SIZE = 500;
export const MIN_SIZE_FOR_EXCLUSIONS = 4;
export const MESSAGE_MAX_LENGTH = 2048;
export const OTP_LENGTH = 6;
export const MAX_BUDGET_MINOR = 50_000_000; // ₹5,00,000 in paise (generous upper cap)
export const MAX_GROUP_BUDGET_MINOR = 5_000_000; // ₹50,000 in paise, per researched group budget tiers

export const GROUP_TYPES = ['draw', 'wishlist_only'] as const;
export const GROUP_STATUSES = ['draft', 'open', 'drawn', 'archived'] as const;
export const EXCLUDE_MODES = ['none', 'manual', 'previous_draw'] as const;
export const EXCLUSION_DIRECTIONS = ['mutual', 'one_way'] as const;
export const OTP_PURPOSES = ['signin', 'create_group'] as const;
export const INVITE_STATUSES = ['pending', 'joined', 'opened_reveal'] as const;

// ---------------------------------------------------------------------------
// Primitive Validators
// ---------------------------------------------------------------------------
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'Enter an email address.')
  .max(320, 'Email address must be 320 characters or fewer.')
  .email('Enter a valid email address.')
  .refine((val) => {
    const local = val.split('@')[0] ?? '';
    return local.length > 0 && local.length <= 64;
  }, 'Enter a valid email address.');

export const otpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Enter the 6-digit verification code.');

export const uuidSchema = z.string().uuid('Invalid identifier.');

export const capabilityTokenSchema = z
  .string()
  .trim()
  .min(32, 'Invalid token.')
  .max(128, 'Invalid token.')
  .regex(/^[A-Za-z0-9_-]+$/, 'Invalid token format.');

export const displayNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter a name.')
  .max(80, 'Name must be 80 characters or fewer.');

export const safeHttpUrlSchema = z
  .string()
  .trim()
  .max(2048, 'URL is too long.')
  .refine((raw) => {
    try {
      const parsed = new URL(raw);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'URL must start with http:// or https://.');

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD format.');

export const currencyCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter ISO code.');

const calendarDateSchema = isoDateSchema.refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, 'Enter a real calendar date.');

// ---------------------------------------------------------------------------
// User & Auth Schemas
// ---------------------------------------------------------------------------
export const userSchema = z.object({
  id: uuidSchema,
  email: emailSchema,
  displayName: z.string().max(80).nullable(),
  createdAt: z.string().datetime(),
});

export const otpPurposeSchema = z.enum(OTP_PURPOSES);

export const otpRequestSchema = z.object({
  email: emailSchema,
  purpose: otpPurposeSchema.default('signin'),
});

export const otpVerifySchema = z.object({
  email: emailSchema,
  code: otpCodeSchema,
  purpose: otpPurposeSchema.default('signin'),
});

// ---------------------------------------------------------------------------
// Participant & Invitation Schemas
// ---------------------------------------------------------------------------
export const participantInputSchema = z.object({
  clientId: z.string().trim().min(1).max(64).optional(),
  name: displayNameSchema,
  email: emailSchema.nullable().optional(),
  participatesInDraw: z.boolean().default(true),
  isOrganiser: z.boolean().default(false),
});

export const participantCreateSchema = z.object({
  name: displayNameSchema,
  email: emailSchema.nullable().optional(),
  participatesInDraw: z.boolean().default(true),
});

export const participantUpdateSchema = z
  .object({
    name: displayNameSchema.optional(),
    email: emailSchema.nullable().optional(),
    participatesInDraw: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update.',
  });

export const inviteJoinSchema = z.object({
  name: displayNameSchema,
  email: emailSchema.nullable().optional(),
});

export const invitationTokenParamSchema = z.object({
  token: capabilityTokenSchema,
});

// ---------------------------------------------------------------------------
// Exclusion & Group Schemas
// ---------------------------------------------------------------------------
export const exclusionRuleSchema = z
  .object({
    giverId: z.string().trim().min(1).max(64),
    excludedId: z.string().trim().min(1).max(64),
    direction: z.enum(EXCLUSION_DIRECTIONS).default('mutual'),
  })
  .refine((rule) => rule.giverId !== rule.excludedId, {
    message: 'A participant cannot exclude themselves.',
  });

export const validateExclusionsSchema = z.object({
  participantIds: z.array(z.string().trim().min(1).max(64)).min(MIN_GROUP_SIZE).max(MAX_GROUP_SIZE),
  exclusions: z.array(exclusionRuleSchema).default([]),
});

export const updateExclusionsSchema = z.object({
  excludeMode: z.enum(EXCLUDE_MODES),
  rules: z.array(exclusionRuleSchema).default([]),
});

export const groupCreateSchema = z
  .object({
    type: z.enum(GROUP_TYPES).default('draw'),
    title: z.string().trim().min(1, 'Enter a celebration name.').max(120),
    occasion: z.string().trim().min(1, 'Select an occasion.').max(80),
    eventDate: isoDateSchema.nullable().optional(),
    budgetMinor: z.number().int().min(0).max(MAX_BUDGET_MINOR).nullable().optional(),
    currency: currencyCodeSchema.default('INR'),
    message: z.string().trim().max(MESSAGE_MAX_LENGTH).nullable().optional(),
    excludeMode: z.enum(EXCLUDE_MODES).default('none'),
    participants: z.array(participantInputSchema).min(MIN_GROUP_SIZE).max(MAX_GROUP_SIZE),
    exclusions: z.array(exclusionRuleSchema).default([]),
  })
  .superRefine((group, ctx) => {
    if (group.type === 'draw') {
      const activeDrawers = group.participants.filter((p) => p.participatesInDraw);
      if (activeDrawers.length < MIN_GROUP_SIZE) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['participants'],
          message: `At least ${MIN_GROUP_SIZE} participants must participate in the draw.`,
        });
      }
      if (group.exclusions.length > 0 && activeDrawers.length < MIN_SIZE_FOR_EXCLUSIONS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['exclusions'],
          message: `Exclusions require at least ${MIN_SIZE_FOR_EXCLUSIONS} active drawing participants.`,
        });
      }
    }
  });

export const groupUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    occasion: z.string().trim().min(1).max(80).optional(),
    eventDate: isoDateSchema.nullable().optional(),
    budgetMinor: z.number().int().min(0).max(MAX_BUDGET_MINOR).nullable().optional(),
    currency: currencyCodeSchema.optional(),
    message: z.string().trim().max(MESSAGE_MAX_LENGTH).nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update.',
  });

/** Metadata-only creation; participants and exclusions are separate future APIs. */
export const managedGroupCreateSchema = z
  .object({
    type: z.enum(GROUP_TYPES).default('draw'),
    title: z.string().trim().min(1, 'Enter a group name.').max(120),
    occasion: z.string().trim().min(1, 'Select an event type.').max(80),
    eventDate: calendarDateSchema.nullable().optional(),
    budgetMinor: z.number().int().min(0).max(MAX_GROUP_BUDGET_MINOR).nullable().optional(),
    currency: currencyCodeSchema.default('INR'),
    description: z.string().trim().max(MESSAGE_MAX_LENGTH).nullable().optional(),
    excludeMode: z.enum(['none', 'manual']).default('none'),
  })
  .strict()
  .superRefine((group, ctx) => {
    if (group.type === 'wishlist_only' && group.excludeMode !== 'none') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['excludeMode'],
        message: 'Wish-list-only groups do not use draw exclusions.',
      });
    }
  });

export const managedGroupUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    occasion: z.string().trim().min(1).max(80).optional(),
    eventDate: calendarDateSchema.nullable().optional(),
    budgetMinor: z.number().int().min(0).max(MAX_GROUP_BUDGET_MINOR).nullable().optional(),
    currency: currencyCodeSchema.optional(),
    description: z.string().trim().max(MESSAGE_MAX_LENGTH).nullable().optional(),
    excludeMode: z.enum(['none', 'manual']).optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update.',
  });

// ---------------------------------------------------------------------------
// Wishlist Item Schema
// ---------------------------------------------------------------------------
export const wishlistItemInputSchema = z.object({
  title: z.string().trim().min(1, 'Enter a gift idea.').max(160),
  url: safeHttpUrlSchema.nullable().optional(),
  priceMinor: z.number().int().min(0).max(MAX_BUDGET_MINOR).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

// ---------------------------------------------------------------------------
// Standard API Error Envelope
// ---------------------------------------------------------------------------
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    fieldErrors?: Record<string, string[]>;
  };
}

export function zodFieldErrors(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : '_root';
    if (!out[key]) out[key] = [];
    out[key]!.push(issue.message);
  }
  return out;
}
