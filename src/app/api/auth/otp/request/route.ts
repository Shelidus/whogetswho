import { getClientIp, isSameOriginRequest, rejectCrossOrigin } from '@/lib/auth/csrf';
import { authJsonResponse, MAX_AUTH_REQUEST_BYTES } from '@/lib/auth/http';
import { createDrizzleOtpStore, requestEmailOtp } from '@/lib/auth/otp';
import { createDrizzleRateLimitStore } from '@/lib/auth/rate-limit';
import { getEnv } from '@/lib/env';
import { readBoundedJsonBody } from '@/lib/http/read-bounded-json';
import { getMailProvider } from '@/lib/mail/provider';
import { otpRequestSchema, zodFieldErrors } from '@/lib/validation/schemas';

export async function POST(request: Request) {
  const env = getEnv();
  if (!isSameOriginRequest(request, env.NEXT_PUBLIC_APP_URL)) {
    return rejectCrossOrigin();
  }

  const bodyResult = await readBoundedJsonBody(request, MAX_AUTH_REQUEST_BYTES);
  if (bodyResult.status === 'too_large') {
    return authJsonResponse(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Please enter a valid email address.',
          fieldErrors: { _root: ['Request body must be no larger than 4 KiB.'] },
        },
      },
      { status: 400 },
    );
  }
  if (bodyResult.status === 'invalid') {
    return authJsonResponse(
      { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
      { status: 400 },
    );
  }

  const parsed = otpRequestSchema.safeParse(bodyResult.value);
  if (!parsed.success) {
    return authJsonResponse(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Please enter a valid email address.',
          fieldErrors: zodFieldErrors(parsed.error),
        },
      },
      { status: 400 },
    );
  }

  const result = await requestEmailOtp(
    {
      email: parsed.data.email,
      purpose: parsed.data.purpose,
      clientIp: getClientIp(request, env.TRUSTED_PROXY_HOPS),
    },
    {
      otpStore: createDrizzleOtpStore(),
      rateLimitStore: createDrizzleRateLimitStore(),
      mailProvider: getMailProvider(),
      otpSecret: env.OTP_SECRET,
    },
  );

  if (result.status === 'cooldown') {
    return authJsonResponse(
      {
        error: {
          code: 'OTP_COOLDOWN',
          message: `Please wait ${result.retryAfterSeconds} seconds before requesting another code.`,
        },
        retryAfterSeconds: result.retryAfterSeconds,
      },
      { status: 409, headers: { 'Retry-After': String(result.retryAfterSeconds) } },
    );
  }

  if (result.status === 'rate_limited') {
    return authJsonResponse(
      {
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many verification code requests. Please try again later.',
        },
        retryAfterSeconds: result.retryAfterSeconds,
      },
      { status: 429, headers: { 'Retry-After': String(result.retryAfterSeconds) } },
    );
  }

  if (result.status === 'delivery_failed') {
    return authJsonResponse(
      {
        error: {
          code: 'OTP_DELIVERY_FAILED',
          message: 'We could not deliver your verification code. Please try again shortly.',
        },
      },
      { status: 503, headers: { 'Retry-After': '1' } },
    );
  }

  // Anti-enumeration: identical response shape regardless of whether user exists.
  return authJsonResponse(
    {
      status: 'sent',
      cooldownSeconds: result.cooldownSeconds,
      expiresInSeconds: result.expiresInSeconds,
    },
    { status: 200 },
  );
}
