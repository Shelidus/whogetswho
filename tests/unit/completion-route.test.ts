import { beforeEach, describe, expect, it, vi } from 'vitest';

const runtimeMocks = vi.hoisted(() => ({
  createRuntimeGroupCompletionApi: vi.fn(),
}));

vi.mock('@/lib/groups/completion-route-runtime', () => runtimeMocks);

import { POST } from '@/app/api/groups/complete/route';

describe('group completion route runtime initialization', () => {
  beforeEach(() => {
    runtimeMocks.createRuntimeGroupCompletionApi.mockReset();
  });

  it('returns the generic JSON error envelope and no-store policy when runtime initialization throws', async () => {
    runtimeMocks.createRuntimeGroupCompletionApi.mockImplementation(() => {
      throw new Error('Invalid environment configuration: DATABASE_URL: DATABASE_URL is required');
    });

    const response = await POST(
      new Request('http://localhost:3000/api/groups/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
      }),
    );
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(JSON.parse(text)).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'The request could not be completed.',
      },
    });
    expect(text).not.toContain('DATABASE_URL');
  });

  it('delegates to the runtime completion handler when initialization succeeds', async () => {
    const complete = vi.fn(async () => new Response('{"ok":true}', { status: 201 }));
    runtimeMocks.createRuntimeGroupCompletionApi.mockReturnValue({ complete });

    const request = new Request('http://localhost:3000/api/groups/complete', {
      method: 'POST',
    });
    const response = await POST(request);

    expect(complete).toHaveBeenCalledWith(request);
    expect(response.status).toBe(201);
  });
});
