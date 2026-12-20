import { NextResponse } from 'next/server';
import { getClientIp, isSameOriginRequest, rejectCrossOrigin } from '@/lib/auth/csrf';
import { createDrizzleOtpStore, verifyEmailOtp } from '@/lib/auth/otp';
import { createDrizzleRateLimitStore } from '@/lib/auth/rate-limit';
import {
  buildSessionCookieOptions,
  createDrizzleSessionStore,
  createSessionForEmail,
} from '@/lib/auth/session';
import { getEnv } from '@/lib/env';
import { otpVerifySchema, zodFieldErrors } from '@/lib/validation/schemas';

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

  const parsed = otpVerifySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Please enter a valid email and 6-digit verification code.',
          fieldErrors: zodFieldErrors(parsed.error),
        },
      },
      { status: 400 },
    );
  }

  const verified = await verifyEmailOtp(
    {
      email: parsed.data.email,
      purpose: parsed.data.purpose,
      code: parsed.data.code,
      clientIp: getClientIp(request, env.TRUSTED_PROXY_HOPS),
    },
    {
      otpStore: createDrizzleOtpStore(),
      rateLimitStore: createDrizzleRateLimitStore(),
      otpSecret: env.OTP_SECRET,
    },
  );

  if (verified.status === 'rate_limited') {
    return NextResponse.json(
      {
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many verification attempts. Please wait and try again.',
        },
        retryAfterSeconds: verified.retryAfterSeconds,
      },
      { status: 429, headers: { 'Retry-After': String(verified.retryAfterSeconds) } },
    );
  }

  if (verified.status === 'too_many_attempts') {
    return NextResponse.json(
      {
        error: {
          code: 'OTP_TOO_MANY_ATTEMPTS',
          message: 'Too many incorrect attempts. Please request a new code.',
        },
      },
      { status: 429 },
    );
  }

  if (verified.status === 'expired') {
    return NextResponse.json(
      {
        error: {
          code: 'OTP_EXPIRED',
          message: 'This verification code has expired. Please request a new code.',
        },
      },
      { status: 400 },
    );
  }

  if (verified.status === 'replayed') {
    return NextResponse.json(
      {
        error: {
          code: 'OTP_ALREADY_USED',
          message: 'This verification code has already been used. Please request a new code.',
        },
      },
      { status: 400 },
    );
  }

  if (verified.status !== 'verified') {
    return NextResponse.json(
      {
        error: {
          code: 'OTP_INVALID',
          message: 'Invalid verification code.',
        },
      },
      { status: 400 },
    );
  }

  const session = await createSessionForEmail(verified.email, {
    store: createDrizzleSessionStore(),
    sessionSecret: env.SESSION_SECRET,
  });

  const response = NextResponse.json(
    {
      user: {
        id: session.user.id,
        email: session.user.email,
        displayName: session.user.displayName,
        createdAt: session.user.createdAt.toISOString(),
      },
    },
    { status: 200 },
  );

  response.cookies.set({
    ...buildSessionCookieOptions(session.expiresAt, env.NODE_ENV === 'production'),
    value: session.rawToken,
  });
  return response;
}
