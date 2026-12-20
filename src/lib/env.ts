import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  NEXT_PUBLIC_APP_URL: z.string().url().default('http://localhost:3000'),
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  OTP_SECRET: z.string().min(32, 'OTP_SECRET must be at least 32 characters'),
  INVITE_TOKEN_SECRET: z.string().min(32, 'INVITE_TOKEN_SECRET must be at least 32 characters'),
  EMAIL_PROVIDER: z.enum(['console', 'mailpit', 'resend']).default('console'),
  EMAIL_FROM: z.string().min(3).default('Secret Santa <noreply@example.com>'),
  MAILPIT_HOST: z.string().default('127.0.0.1'),
  MAILPIT_PORT: z.coerce.number().int().positive().default(1025),
  RESEND_API_KEY: z.string().optional().default(''),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

export type ServerEnv = z.infer<typeof envSchema>;

let cachedEnv: ServerEnv | null = null;

/**
 * Lazily parses and caches server environment variables.
 * Calling this lazily avoids crashing `next build` when runtime-only secrets
 * are not injected during static compilation.
 */
export function getEnv(): ServerEnv {
  if (cachedEnv) return cachedEnv;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  if (parsed.data.EMAIL_PROVIDER === 'resend' && !parsed.data.RESEND_API_KEY) {
    throw new Error('RESEND_API_KEY is required when EMAIL_PROVIDER="resend"');
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}
