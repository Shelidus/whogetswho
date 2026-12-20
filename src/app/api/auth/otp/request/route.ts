import { NextResponse } from 'next/server';
import { getClientIp, isSameOriginRequest, rejectCrossOrigin } from '@/lib/auth/csrf';
import { createDrizzleOtpStore, requestEmailOtp } from '@/lib/auth/otp';
import { createDrizzleRateLimitStore } from '@/lib/auth/rate-limit';
import { getEnv } from '@/lib/env';
import { getMailProvider } from '@/lib/mail/provider';
import { otpRequestSchema, zodFieldErrors } from '@/lib/validation/schemas';

export async function POST(request: Request) {
  const env = getEnv();
  if (!isSameOriginRequest(request, env.NEXT_PUBLIC_APP_URL)) {
    return rejectCrossOrigin();
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
      { status: 400 },
    );
  }

  const parsed = otpRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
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
    return NextResponse.json(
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
    return NextResponse.json(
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
    return NextResponse.json(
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
  return NextResponse.json(
    {
      status: 'sent',
      cooldownSeconds: result.cooldownSeconds,
      expiresInSeconds: result.expiresInSeconds,
    },
    { status: 200 },
  );
}
