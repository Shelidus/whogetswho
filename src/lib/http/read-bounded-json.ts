export type BoundedJsonReadResult =
  { status: 'ok'; value: unknown } | { status: 'too_large' } | { status: 'invalid' };

/**
 * Reads and parses a JSON request body while enforcing a byte limit both from
 * Content-Length (when present and numeric) and while streaming chunks, so
 * oversized chunked requests are cancelled as soon as they cross the cap.
 */
export async function readBoundedJsonBody(
  request: Request,
  maxBytes: number,
): Promise<BoundedJsonReadResult> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const trimmedContentLength = contentLengthHeader.trim();
    if (/^\d+$/.test(trimmedContentLength) && Number(trimmedContentLength) > maxBytes) {
      return { status: 'too_large' };
    }
  }

  const body = request.body;
  if (!body) {
    return { status: 'invalid' };
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let tooLarge = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        tooLarge = true;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return { status: 'invalid' };
  } finally {
    reader.releaseLock();
  }

  if (tooLarge) return { status: 'too_large' };

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let raw: string;
  try {
    raw = new TextDecoder().decode(bytes);
  } catch {
    return { status: 'invalid' };
  }
  try {
    return { status: 'ok', value: JSON.parse(raw) as unknown };
  } catch {
    return { status: 'invalid' };
  }
}
