import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertMailProviderPolicy, assertProductionConfigPolicy } from '@/lib/env';
import { buildInviteEmail, buildOtpEmail } from '@/lib/mail/templates';
import {
  ConsoleMailProvider,
  MailjetMailProvider,
  ResendMailProvider,
  type EmailMessage,
} from '@/lib/mail/provider';

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) delete process.env[key];
  }
  Object.assign(process.env, ORIGINAL_ENV);
});

describe('mail provider policy', () => {
  it('forbids the console provider in production and allows safe production providers', () => {
    expect(() =>
      assertMailProviderPolicy({
        NODE_ENV: 'production',
        EMAIL_PROVIDER: 'console',
        RESEND_API_KEY: '',
      }),
    ).toThrow(/console.*not allowed in production/i);

    expect(() =>
      assertMailProviderPolicy({
        NODE_ENV: 'production',
        EMAIL_PROVIDER: 'mailpit',
        RESEND_API_KEY: '',
      }),
    ).not.toThrow();

    expect(() =>
      assertMailProviderPolicy({
        NODE_ENV: 'production',
        EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: 're_test_key',
      }),
    ).not.toThrow();

    expect(() =>
      assertMailProviderPolicy({
        NODE_ENV: 'production',
        EMAIL_PROVIDER: 'mailjet',
        RESEND_API_KEY: '',
        MAILJET_API_KEY: 'mj_key',
        MAILJET_SECRET_KEY: 'mj_secret',
      }),
    ).not.toThrow();
  });

  it('allows console locally in development/test and requires provider credentials', () => {
    expect(() =>
      assertMailProviderPolicy({
        NODE_ENV: 'development',
        EMAIL_PROVIDER: 'console',
        RESEND_API_KEY: '',
      }),
    ).not.toThrow();
    expect(() =>
      assertMailProviderPolicy({
        NODE_ENV: 'test',
        EMAIL_PROVIDER: 'console',
        RESEND_API_KEY: '',
      }),
    ).not.toThrow();
    expect(() =>
      assertMailProviderPolicy({
        NODE_ENV: 'development',
        EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: '',
      }),
    ).toThrow(/RESEND_API_KEY/);

    expect(() =>
      assertMailProviderPolicy({
        NODE_ENV: 'development',
        EMAIL_PROVIDER: 'mailjet',
        RESEND_API_KEY: '',
        MAILJET_API_KEY: 'mj_key',
        MAILJET_SECRET_KEY: '',
      }),
    ).toThrow(/MAILJET_API_KEY and MAILJET_SECRET_KEY/);

    expect(() =>
      assertMailProviderPolicy({
        NODE_ENV: 'development',
        EMAIL_PROVIDER: 'mailjet',
        RESEND_API_KEY: '',
        MAILJET_API_KEY: '',
        MAILJET_SECRET_KEY: 'mj_secret',
      }),
    ).toThrow(/MAILJET_API_KEY and MAILJET_SECRET_KEY/);
  });

  it('enforces the policy when selecting a provider via getEnv/getMailProvider', async () => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('EMAIL_PROVIDER', 'console');
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://planner.example.test');
    vi.stubEnv('DATABASE_URL', 'postgresql://user:pass@localhost:5432/test');
    vi.stubEnv('SESSION_SECRET', 's'.repeat(32));
    vi.stubEnv('OTP_SECRET', 'o'.repeat(32));
    vi.stubEnv('INVITE_TOKEN_SECRET', 'i'.repeat(32));

    const providerModule = await import('@/lib/mail/provider');
    expect(() => providerModule.getMailProvider()).toThrow(/console.*not allowed in production/i);

    vi.stubEnv('EMAIL_PROVIDER', 'resend');
    vi.stubEnv('EMAIL_FROM', 'Secret Santa <noreply@planner.example.test>');
    vi.stubEnv('RESEND_API_KEY', 're_test_key');
    vi.resetModules();
    const freshEnv = await import('@/lib/env');
    expect(() => freshEnv.getEnv()).not.toThrow();
    const freshProvider = await import('@/lib/mail/provider');
    expect(freshProvider.getMailProvider()).toBeInstanceOf(freshProvider.ResendMailProvider);

    vi.stubEnv('EMAIL_PROVIDER', 'mailjet');
    vi.stubEnv('EMAIL_FROM', 'WhoGetsWho <no-reply@whogetswho.dpdns.org>');
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('MAILJET_API_KEY', 'mj_test_key');
    vi.stubEnv('MAILJET_SECRET_KEY', 'mj_test_secret');
    vi.resetModules();
    const mailjetEnv = await import('@/lib/env');
    expect(() => mailjetEnv.getEnv()).not.toThrow();
    const mailjetProvider = await import('@/lib/mail/provider');
    expect(mailjetProvider.getMailProvider()).toBeInstanceOf(mailjetProvider.MailjetMailProvider);
    vi.resetModules();
  });

  it('rejects localhost and example.com fallbacks in production while preserving local dev behavior', () => {
    expect(() =>
      assertProductionConfigPolicy({
        NODE_ENV: 'development',
        NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
        EMAIL_FROM: 'Secret Santa <noreply@example.com>',
      }),
    ).not.toThrow();

    expect(() =>
      assertProductionConfigPolicy({
        NODE_ENV: 'production',
        NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
        EMAIL_FROM: 'MerryMeet <noreply@merrymeet.app>',
      }),
    ).toThrow(/NEXT_PUBLIC_APP_URL/i);

    expect(() =>
      assertProductionConfigPolicy({
        NODE_ENV: 'production',
        NEXT_PUBLIC_APP_URL: 'https://127.0.0.1:3000',
        EMAIL_FROM: 'MerryMeet <noreply@merrymeet.app>',
      }),
    ).toThrow(/NEXT_PUBLIC_APP_URL/i);

    expect(() =>
      assertProductionConfigPolicy({
        NODE_ENV: 'production',
        NEXT_PUBLIC_APP_URL: 'https://merrymeet.app',
        EMAIL_FROM: 'Secret Santa <noreply@example.com>',
      }),
    ).toThrow(/EMAIL_FROM/i);

    expect(() =>
      assertProductionConfigPolicy({
        NODE_ENV: 'production',
        NEXT_PUBLIC_APP_URL: 'https://merrymeet.app',
        EMAIL_FROM: 'MerryMeet <noreply@merrymeet.app>',
      }),
    ).not.toThrow();
  });
});

describe('ConsoleMailProvider redaction', () => {
  it('never logs recipient, subject, body, invite URL, or token material', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const token = 'SECRET_TOKEN_'.repeat(4);
    const message: EmailMessage = {
      to: 'recipient@example.com',
      subject: 'You are invited to Secret Party',
      text: `Open https://planner.example.test/i#${token}`,
      html: `<a href="https://planner.example.test/i#${token}">Open</a>`,
    };
    const provider = new ConsoleMailProvider();
    const result = await provider.send(message);

    expect(result.provider).toBe('console');
    expect(result.id).toMatch(/^console-/);
    expect(infoSpy).toHaveBeenCalledTimes(1);
    const logged = infoSpy.mock.calls.map((call) => JSON.stringify(call)).join('\n');
    expect(logged).not.toContain('recipient@example.com');
    expect(logged).not.toContain('Secret Party');
    expect(logged).not.toContain(token);
    expect(logged).not.toContain('/i#');
    expect(logged).not.toContain('Open https');
    expect(logged).toContain('"recipientRedacted":true');
    expect(logged).toContain('"subjectRedacted":true');
    expect(logged).toContain('"bodyRedacted":true');
  });
});

describe('ResendMailProvider error sanitization', () => {
  it('sends via the Resend REST API and returns the provider message ID', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ id: 'email_123' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const provider = new ResendMailProvider({
      apiKey: 're_test_key',
      from: 'Secret Santa <noreply@example.test>',
    });
    const result = await provider.send({
      to: 'participant@example.com',
      subject: 'Invitation',
      text: 'Open https://planner.example.test/i#token',
      html: '<p>Open</p>',
    });
    expect(result).toEqual({ id: 'email_123', provider: 'resend' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_test_key');
    const sentBody = JSON.parse(String(init.body));
    expect(sentBody.to).toEqual(['participant@example.com']);
    expect(sentBody.subject).toBe('Invitation');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('handles Resend request timeouts safely without exposing secrets or recipients', async () => {
    const timeoutErr = new Error(
      'The operation timed out for re_secret_key participant@example.com',
    );
    timeoutErr.name = 'TimeoutError';
    const fetchMock = vi.fn(async () => {
      throw timeoutErr;
    });
    vi.stubGlobal('fetch', fetchMock);
    const provider = new ResendMailProvider({
      apiKey: 're_secret_key',
      from: 'MerryMeet <noreply@merrymeet.app>',
      timeoutMs: 2500,
    });

    await expect(
      provider.send({
        to: 'participant@example.com',
        subject: 'Invitation',
        text: 'body',
        html: '<p>body</p>',
      }),
    ).rejects.toThrow('Resend API request timed out.');
  });

  it('discards provider response bodies and errors with status only', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            message: 'Invalid recipient participant@example.com',
            token: 'SECRET_TOKEN',
          }),
          { status: 422, headers: { 'content-type': 'application/json' } },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const provider = new ResendMailProvider({ apiKey: 're_test_key', from: 'a@b.test' });

    let thrown: unknown;
    try {
      await provider.send({
        to: 'participant@example.com',
        subject: 'Invitation',
        text: 'body',
        html: '<p>body</p>',
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    const text = String((thrown as Error).message);
    expect(text).toBe('Resend API error (422)');
    expect(text).not.toContain('participant@example.com');
    expect(text).not.toContain('SECRET_TOKEN');
    expect(text).not.toContain('Invalid recipient');
  });

  it('rejects malformed or missing-ID success responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not-json', { status: 200 })),
    );
    const provider = new ResendMailProvider({ apiKey: 're_test_key', from: 'a@b.test' });
    await expect(
      provider.send({ to: 'p@example.com', subject: 'x', text: 'x', html: 'x' }),
    ).rejects.toThrow('Resend API returned an invalid response.');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ id: '' }), { status: 200 })),
    );
    await expect(
      provider.send({ to: 'p@example.com', subject: 'x', text: 'x', html: 'x' }),
    ).rejects.toThrow('Resend API returned an invalid response.');
  });
});

describe('MailjetMailProvider', () => {
  it('sends via Mailjet Send API v3.1 with Basic Auth, formatted sender, and returns message UUID', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          Messages: [
            {
              Status: 'success',
              To: [
                {
                  Email: 'participant@example.com',
                  MessageUUID: 'mj-uuid-123',
                  MessageID: 987654321,
                },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const provider = new MailjetMailProvider({
      apiKey: 'mj_key_test',
      secretKey: 'mj_secret_test',
      from: 'WhoGetsWho <no-reply@whogetswho.dpdns.org>',
    });

    const otpMsg = buildOtpEmail({
      to: 'participant@example.com',
      code: '123456',
      purpose: 'create_group',
      expiresInMinutes: 10,
    });
    const result = await provider.send(otpMsg);

    expect(result).toEqual({ id: 'mj-uuid-123', provider: 'mailjet' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.mailjet.com/v3.1/send');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(
      `Basic ${Buffer.from('mj_key_test:mj_secret_test', 'utf8').toString('base64')}`,
    );
    expect(headers['Content-Type']).toBe('application/json');
    expect(init.signal).toBeInstanceOf(AbortSignal);

    const sentBody = JSON.parse(String(init.body));
    expect(sentBody).toEqual({
      Messages: [
        {
          From: {
            Email: 'no-reply@whogetswho.dpdns.org',
            Name: 'WhoGetsWho',
          },
          To: [{ Email: 'participant@example.com' }],
          Subject: otpMsg.subject,
          TextPart: otpMsg.text,
          HTMLPart: otpMsg.html,
        },
      ],
    });
  });

  it('supports plain email sender addresses and invitation emails with numeric MessageID fallback', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          Messages: [
            {
              Status: 'success',
              To: [{ MessageID: 1152921504606847000 }],
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const provider = new MailjetMailProvider({
      apiKey: 'mj_key_test',
      secretKey: 'mj_secret_test',
      from: 'no-reply@whogetswho.dpdns.org',
    });

    const inviteMsg = buildInviteEmail({
      to: 'sam@example.com',
      participantName: 'Sam',
      groupTitle: 'Office Gift Swap',
      occasion: 'Holiday',
      eventDate: '2026-12-25',
      inviteUrl: 'https://whogetswho.dpdns.org/i#' + 'A'.repeat(43),
    });

    const result = await provider.send(inviteMsg);
    expect(result).toEqual({ id: '1152921504606847000', provider: 'mailjet' });

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const sentBody = JSON.parse(String(init.body));
    expect(sentBody.Messages[0].From).toEqual({ Email: 'no-reply@whogetswho.dpdns.org' });
  });

  it('handles Mailjet timeouts and network errors without exposing credentials or recipients', async () => {
    const timeoutErr = new Error('Timed out for mj_secret_test participant@example.com');
    timeoutErr.name = 'TimeoutError';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw timeoutErr;
      }),
    );

    const provider = new MailjetMailProvider({
      apiKey: 'mj_key_test',
      secretKey: 'mj_secret_test',
      from: 'no-reply@whogetswho.dpdns.org',
      timeoutMs: 2500,
    });

    await expect(
      provider.send({
        to: 'participant@example.com',
        subject: 'OTP',
        text: '123456',
        html: '<p>123456</p>',
      }),
    ).rejects.toThrow('Mailjet API request timed out.');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED mj_secret_test participant@example.com');
      }),
    );

    await expect(
      provider.send({
        to: 'participant@example.com',
        subject: 'OTP',
        text: '123456',
        html: '<p>123456</p>',
      }),
    ).rejects.toThrow('Mailjet API request failed.');
  });

  it('discards Mailjet error bodies and rejects malformed or non-success payloads', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              ErrorMessage: 'Bad key mj_secret_test for participant@example.com',
            }),
            { status: 401, headers: { 'content-type': 'application/json' } },
          ),
      ),
    );

    const provider = new MailjetMailProvider({
      apiKey: 'mj_key_test',
      secretKey: 'mj_secret_test',
      from: 'no-reply@whogetswho.dpdns.org',
    });

    let thrown: unknown;
    try {
      await provider.send({
        to: 'participant@example.com',
        subject: 'OTP',
        text: 'body',
        html: '<p>body</p>',
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    const message = String((thrown as Error).message);
    expect(message).toBe('Mailjet API error (401)');
    expect(message).not.toContain('mj_secret_test');
    expect(message).not.toContain('participant@example.com');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not-json', { status: 200 })),
    );
    await expect(
      provider.send({ to: 'p@example.com', subject: 'x', text: 'x', html: 'x' }),
    ).rejects.toThrow('Mailjet API returned an invalid response.');

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ Messages: [{ Status: 'error', Errors: [{ ErrorMessage: 'leak' }] }] }),
            { status: 200 },
          ),
      ),
    );
    await expect(
      provider.send({ to: 'p@example.com', subject: 'x', text: 'x', html: 'x' }),
    ).rejects.toThrow('Mailjet API returned an invalid response.');
  });
});

describe('invitation email template', () => {
  const TOKEN = 'A'.repeat(43);
  const INVITE_URL = `https://planner.example.test/i#${TOKEN}`;

  it('includes the fragment invitation link, event details, and personal-link warning', () => {
    const message = buildInviteEmail({
      to: 'sam@example.com',
      participantName: 'Sam',
      groupTitle: 'Office Secret Santa',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      inviteUrl: INVITE_URL,
    });

    expect(message.to).toBe('sam@example.com');
    expect(message.subject).toBe("You're invited to Office Secret Santa");
    expect(message.text).toContain('Hi Sam,');
    expect(message.text).toContain('"Office Secret Santa"');
    expect(message.text).toContain('Secret Santa');
    expect(message.text).toContain('2026-12-25');
    expect(message.text).toContain(INVITE_URL);
    expect(message.text).toContain('personal to you');
    expect(message.html).toContain(`href="${INVITE_URL}"`);
    expect(message.html).toContain('personal to you');

    const noDate = buildInviteEmail({
      to: 'sam@example.com',
      participantName: 'Sam',
      groupTitle: 'Office Secret Santa',
      occasion: 'Secret Santa',
      eventDate: null,
      inviteUrl: INVITE_URL,
    });
    expect(noDate.text).not.toContain(' on ');
    expect(noDate.html).not.toContain('Date:');
  });

  it('escapes HTML fields and sanitizes subject header injection attempts', () => {
    const message = buildInviteEmail({
      to: 'sam@example.com',
      participantName: '<img src=x onerror=alert(1)>',
      groupTitle: 'Party <b>"&\r\nBcc: evil@example.com',
      occasion: 'Diwali & <script>alert(1)</script>',
      eventDate: '2026-12-25<script>',
      inviteUrl: `https://planner.example.test/i?a=1&b="x"#${TOKEN}`,
    });

    expect(message.subject).not.toMatch(/[\r\n\u0000-\u001f\u007f]/);
    expect(message.subject).toContain("You're invited to Party");
    expect(message.subject).toContain('Bcc: evil@example.com');
    expect(message.html).not.toContain('<img src=x');
    expect(message.html).not.toContain('<script>');
    expect(message.html).not.toContain('<b>');
    expect(message.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(message.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(message.html).toContain('Party &lt;b&gt;&quot;&amp;');
    expect(message.html).toContain('a=1&amp;b=&quot;x&quot;#');
    expect(message.html).toContain('href="https://planner.example.test/i?a=1&amp;b=&quot;x&quot;#');
  });

  it('keeps the OTP email contract intact', () => {
    const message = buildOtpEmail({
      to: 'organiser@example.com',
      code: '123456',
      purpose: 'signin',
      expiresInMinutes: 10,
    });
    expect(message.subject).toBe('Your Secret Santa Planner verification code');
    expect(message.text).toContain('123456');
    expect(message.html).toContain('123456');
    expect(message.text).toContain('10 minutes');
  });
});
