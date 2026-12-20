import { getEnv } from '@/lib/env';
import { sendPlainSmtpEmail } from './smtp';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface SendEmailResult {
  id: string;
  provider: 'console' | 'mailpit' | 'resend';
}

export interface MailProvider {
  send(message: EmailMessage): Promise<SendEmailResult>;
}

/**
 * Local development console adapter.
 * Security invariant: NEVER logs message body, OTP codes, session tokens, or invite URLs.
 * Use Mailpit (`EMAIL_PROVIDER="mailpit"`) to inspect local emails in a browser UI.
 */
export class ConsoleMailProvider implements MailProvider {
  async send(message: EmailMessage): Promise<SendEmailResult> {
    const id = `console-${Date.now()}`;
    console.info('[mail:console]', {
      id,
      to: message.to,
      subject: message.subject,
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

/**
 * Production Resend adapter via REST API (zero SDK dependency).
 */
export class ResendMailProvider implements MailProvider {
  constructor(
    private readonly config: {
      apiKey: string;
      from: string;
    },
  ) {}

  async send(message: EmailMessage): Promise<SendEmailResult> {
    const res = await fetch('https://api.resend.com/emails', {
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
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Resend API error (${res.status}): ${body.slice(0, 200)}`);
    }

    const data = (await res.json()) as { id?: string };
    return { id: data.id ?? `resend-${Date.now()}`, provider: 'resend' };
  }
}

export function getMailProvider(): MailProvider {
  const env = getEnv();
  switch (env.EMAIL_PROVIDER) {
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
    default:
      return new ConsoleMailProvider();
  }
}
