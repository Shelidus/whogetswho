import { z } from 'zod';

/**
 * Public application origin used to build invitation links and enforce
 * same-origin mutation checks. Only canonical HTTP(S) origins are accepted:
 * unsupported schemes, credentials, non-root paths, queries, and fragments
 * are rejected. A trailing slash is normalized away via `URL.origin`.
 */
export const appOriginSchema = z
  .string()
  .trim()
  .url('NEXT_PUBLIC_APP_URL must be a valid URL.')
  .superRefine((value, ctx) => {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'NEXT_PUBLIC_APP_URL must be a valid URL.' });
      return;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      ctx.addIssue({
        code: 'custom',
        message: 'NEXT_PUBLIC_APP_URL must use the http or https protocol.',
      });
    }
    if (parsed.username || parsed.password) {
      ctx.addIssue({
        code: 'custom',
        message: 'NEXT_PUBLIC_APP_URL must not contain credentials.',
      });
    }
    if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
      ctx.addIssue({
        code: 'custom',
        message: 'NEXT_PUBLIC_APP_URL must be an origin without path, query, or fragment.',
      });
    }
  })
  .transform((value) => new URL(value).origin);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  NEXT_PUBLIC_APP_URL: appOriginSchema.default('http://localhost:3000'),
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

/**
 * Mail transport policy shared by environment validation and provider
 * selection. The console adapter is a local convenience only; production and
 * other externally visible deployments must use Mailpit or Resend.
 */
export function assertMailProviderPolicy(
  config: Pick<ServerEnv, 'NODE_ENV' | 'EMAIL_PROVIDER' | 'RESEND_API_KEY'>,
): void {
  if (config.NODE_ENV === 'production' && config.EMAIL_PROVIDER === 'console') {
    throw new Error('EMAIL_PROVIDER="console" is not allowed in production.');
  }
  if (config.EMAIL_PROVIDER === 'resend' && !config.RESEND_API_KEY) {
    throw new Error('RESEND_API_KEY is required when EMAIL_PROVIDER="resend"');
  }
}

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
  assertMailProviderPolicy(parsed.data);
  cachedEnv = parsed.data;
  return cachedEnv;
}
