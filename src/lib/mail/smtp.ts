import net from 'node:net';

export interface SmtpSendOptions {
  host: string;
  port: number;
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  timeoutMs?: number;
}

/** Strips CR/LF to prevent SMTP header injection. */
export function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

/** Extracts bare email address from `"Display Name <addr@example.com>"` or `"addr@example.com"`. */
export function extractAddress(headerValue: string): string {
  const clean = sanitizeHeaderValue(headerValue);
  const match = clean.match(/<([^<>]+)>/);
  const addr = (match ? match[1] : clean)?.trim() ?? '';
  if (!addr || /[\s<>]/.test(addr) || !addr.includes('@')) {
    throw new Error('Invalid SMTP email address.');
  }
  return addr;
}

/** Escapes leading dots per RFC 5321 §4.5.2 transparency. */
export function dotStuff(body: string): string {
  return body
    .replace(/\r?\n/g, '\r\n')
    .split('\r\n')
    .map((line) => (line.startsWith('.') ? `.${line}` : line))
    .join('\r\n');
}

/**
 * Minimal zero-dependency plain SMTP client intended exclusively for local
 * development Mailpit (`127.0.0.1:1025`). Never logs message bodies or secrets.
 */
export async function sendPlainSmtpEmail(options: SmtpSendOptions): Promise<{ id: string }> {
  const fromAddr = extractAddress(options.from);
  const toAddr = extractAddress(options.to);
  const fromHeader = sanitizeHeaderValue(options.from);
  const toHeader = sanitizeHeaderValue(options.to);
  const subjectHeader = sanitizeHeaderValue(options.subject);
  const timeoutMs = options.timeoutMs ?? 5_000;
  const boundary = `ss-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const messageId = `<${Date.now()}.${Math.random().toString(16).slice(2)}@localhost>`;

  const rawMime = [
    `From: ${fromHeader}`,
    `To: ${toHeader}`,
    `Subject: ${subjectHeader}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    '',
    options.text,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    '',
    options.html,
    '',
    `--${boundary}--`,
  ].join('\r\n');

  await new Promise<void>((resolve, reject) => {
    const socket = net.createConnection({ host: options.host, port: options.port });
    let buffer = '';
    let settled = false;
    let currentResolve: ((line: string) => void) | null = null;
    let currentReject: ((err: Error) => void) | null = null;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (currentReject) currentReject(err);
      reject(err);
    };

    socket.setTimeout(timeoutMs, () =>
      fail(new Error(`SMTP timeout (${options.host}:${options.port})`)),
    );
    socket.on('error', (err) => fail(err));

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\r\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        // Multi-line SMTP replies use `<code->...`; final line uses `<code >...`.
        if (/^\d{3}( |$)/.test(line) && currentResolve) {
          const resolveFn = currentResolve;
          currentResolve = null;
          currentReject = null;
          resolveFn(line);
        }
      }
    });

    const waitReply = (expectedPrefixes: string[]): Promise<string> =>
      new Promise((res, rej) => {
        currentResolve = (line) => {
          if (expectedPrefixes.some((p) => line.startsWith(p))) {
            res(line);
          } else {
            rej(new Error(`Unexpected SMTP reply: ${line.slice(0, 80)}`));
          }
        };
        currentReject = rej;
      });

    const sendCmd = async (cmd: string, expectedPrefixes: string[]) => {
      const replyPromise = waitReply(expectedPrefixes);
      socket.write(`${cmd}\r\n`);
      return replyPromise;
    };

    (async () => {
      await waitReply(['220']);
      await sendCmd('EHLO localhost', ['250']);
      await sendCmd(`MAIL FROM:<${fromAddr}>`, ['250']);
      await sendCmd(`RCPT TO:<${toAddr}>`, ['250', '251']);
      await sendCmd('DATA', ['354']);
      const dataReply = waitReply(['250']);
      socket.write(`${dotStuff(rawMime)}\r\n.\r\n`);
      await dataReply;
      await sendCmd('QUIT', ['221']).catch(() => {});
      if (!settled) {
        settled = true;
        socket.end();
        resolve();
      }
    })().catch((err) => fail(err instanceof Error ? err : new Error(String(err))));
  });

  return { id: messageId };
}
