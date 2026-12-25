import { assertMailProviderPolicy, getEnv } from '@/lib/env';
import { sendPlainSmtpEmail } from './smtp';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export type MailProviderName = 'console' | 'mailpit' | 'resend' | 'mailjet';

export interface SendEmailResult {
  id: string;
  provider: MailProviderName;
}

export interface MailProvider {
  send(message: EmailMessage): Promise<SendEmailResult>;
}

/**
 * Local development console adapter.
 * Security invariant: NEVER logs message body, recipient, subject, OTP codes,
 * session tokens, or invite URLs. Use Mailpit (`EMAIL_PROVIDER="mailpit"`) to
 * inspect local emails in a browser UI. Forbidden in production.
 */
export class ConsoleMailProvider implements MailProvider {
  async send(message: EmailMessage): Promise<SendEmailResult> {
    void message;
    const id = `console-${Date.now()}`;
    console.info('[mail:console]', {
      id,
      provider: 'console',
      recipientRedacted: true,
      subjectRedacted: true,
      bodyRedacted: true,
    });
    return { id, provider: 'console' };
  }
}

/**
 * Local Mailpit SMTP adapter (`node:net`, zero external dependencies).
 * Intended strictly for local development (e.g. `127.0.0.1:1025`).
 */
export class MailpitMailProvider implements MailProvider {
  constructor(
    private readonly config: {
      host: string;
      port: number;
      from: string;
    },
  ) {}

  async send(message: EmailMessage): Promise<SendEmailResult> {
    const { id } = await sendPlainSmtpEmail({
      host: this.config.host,
      port: this.config.port,
      from: this.config.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    return { id, provider: 'mailpit' };
  }
}

export const RESEND_REQUEST_TIMEOUT_MS = 10_000;

/**
 * Production Resend adapter via REST API (zero SDK dependency).
 */
export class ResendMailProvider implements MailProvider {
  constructor(
    private readonly config: {
      apiKey: string;
      from: string;
      timeoutMs?: number;
    },
  ) {}

  async send(message: EmailMessage): Promise<SendEmailResult> {
    const timeoutMs = this.config.timeoutMs ?? RESEND_REQUEST_TIMEOUT_MS;
    let res: Response;
    try {
      res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.config.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === 'TimeoutError' || error.name === 'AbortError')
      ) {
        throw new Error('Resend API request timed out.');
      }
      throw new Error('Resend API request failed.');
    }

    if (!res.ok) {
      // Never include provider response bodies: they can echo recipient
      // addresses, message content, or request details.
      void res.body?.cancel().catch(() => undefined);
      throw new Error(`Resend API error (${res.status})`);
    }

    let data: { id?: string } | null = null;
    try {
      data = (await res.json()) as { id?: string };
    } catch {
      data = null;
    }
    const id = typeof data?.id === 'string' && data.id.length > 0 ? data.id : null;
    if (!id) {
      throw new Error('Resend API returned an invalid response.');
    }
    return { id, provider: 'resend' };
  }
}

export const MAILJET_REQUEST_TIMEOUT_MS = 10_000;

function parseMailjetFrom(from: string): { Email: string; Name?: string } {
  const trimmed = from.trim();
  const match = /^(.+?)\s*<([^<>]+)>$/.exec(trimmed);
  const rawName = match?.[1];
  const rawEmail = match?.[2];
  if (!rawName || !rawEmail) {
    return { Email: trimmed };
  }
  const name = rawName
    .trim()
    .replace(/^"(.*)"$/, '$1')
    .trim();
  const email = rawEmail.trim();
  return name ? { Email: email, Name: name } : { Email: email };
}

/**
 * Production Mailjet adapter via Send API v3.1 (zero SDK dependency).
 */
export class MailjetMailProvider implements MailProvider {
  constructor(
    private readonly config: {
      apiKey: string;
      secretKey: string;
      from: string;
      timeoutMs?: number;
    },
  ) {}

  async send(message: EmailMessage): Promise<SendEmailResult> {
    const timeoutMs = this.config.timeoutMs ?? MAILJET_REQUEST_TIMEOUT_MS;
    const credentials = Buffer.from(
      `${this.config.apiKey}:${this.config.secretKey}`,
      'utf8',
    ).toString('base64');

    let res: Response;
    try {
      res = await fetch('https://api.mailjet.com/v3.1/send', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${credentials}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          Messages: [
            {
              From: parseMailjetFrom(this.config.from),
              To: [{ Email: message.to }],
              Subject: message.subject,
              TextPart: message.text,
              HTMLPart: message.html,
            },
          ],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === 'TimeoutError' || error.name === 'AbortError')
      ) {
        throw new Error('Mailjet API request timed out.');
      }
      throw new Error('Mailjet API request failed.');
    }

    if (!res.ok) {
      // Never include provider response bodies: they can echo recipient
      // addresses, message content, or request details.
      void res.body?.cancel().catch(() => undefined);
      throw new Error(`Mailjet API error (${res.status})`);
    }

    type MailjetResponse = {
      Messages?: Array<{
        Status?: unknown;
        To?: Array<{
          MessageUUID?: unknown;
          MessageID?: unknown;
        }>;
      }>;
    };

    let data: MailjetResponse | null = null;
    try {
      data = (await res.json()) as MailjetResponse;
    } catch {
      data = null;
    }

    const firstMessage = Array.isArray(data?.Messages) ? data.Messages[0] : null;
    if (!firstMessage || firstMessage.Status !== 'success') {
      throw new Error('Mailjet API returned an invalid response.');
    }

    const firstRecipient = Array.isArray(firstMessage.To) ? firstMessage.To[0] : null;
    const rawUuid = firstRecipient?.MessageUUID;
    const rawId = firstRecipient?.MessageID;
    const id =
      typeof rawUuid === 'string' && rawUuid.length > 0
        ? rawUuid
        : typeof rawId === 'number' && Number.isFinite(rawId)
          ? String(rawId)
          : typeof rawId === 'string' && rawId.length > 0
            ? rawId
            : null;

    if (!id) {
      throw new Error('Mailjet API returned an invalid response.');
    }
    return { id, provider: 'mailjet' };
  }
}

export function getMailProvider(): MailProvider {
  const env = getEnv();
  assertMailProviderPolicy(env);
  switch (env.EMAIL_PROVIDER) {
    case 'mailjet':
      return new MailjetMailProvider({
        apiKey: env.MAILJET_API_KEY,
        secretKey: env.MAILJET_SECRET_KEY,
        from: env.EMAIL_FROM,
      });
    case 'resend':
      return new ResendMailProvider({
        apiKey: env.RESEND_API_KEY,
        from: env.EMAIL_FROM,
      });
    case 'mailpit':
      return new MailpitMailProvider({
        host: env.MAILPIT_HOST,
        port: env.MAILPIT_PORT,
        from: env.EMAIL_FROM,
      });
    case 'console':
      return new ConsoleMailProvider();
  }
}
