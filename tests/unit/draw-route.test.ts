import { beforeEach, describe, expect, it, vi } from 'vitest';

const runtimeMocks = vi.hoisted(() => ({
  createRuntimeGroupDrawApi: vi.fn(),
}));

vi.mock('@/lib/groups/draw-route-runtime', () => runtimeMocks);

import { POST as drawPOST } from '@/app/api/groups/[groupId]/draw/route';
import { POST as redrawPOST } from '@/app/api/groups/[groupId]/redraw/route';

const GROUP_ID = '20000000-0000-4000-8000-000000000001';

describe('draw and redraw route runtime initialization', () => {
  beforeEach(() => {
    runtimeMocks.createRuntimeGroupDrawApi.mockReset();
  });

  it.each([
    ['draw', drawPOST],
    ['redraw', redrawPOST],
  ] as const)(
    'returns the generic JSON error envelope and no-store policy when %s runtime initialization throws',
    async (_label, handler) => {
      runtimeMocks.createRuntimeGroupDrawApi.mockImplementation(() => {
        throw new Error(
          'Invalid environment configuration: DATABASE_URL: DATABASE_URL is required',
        );
      });

      const response = await handler(
        new Request(`http://localhost:3000/api/groups/${GROUP_ID}/draw`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
        }),
        { params: Promise.resolve({ groupId: GROUP_ID }) },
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
    },
  );

  it('delegates draw and redraw requests to the runtime API with the resolved group ID', async () => {
    const draw = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    const redraw = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    runtimeMocks.createRuntimeGroupDrawApi.mockReturnValue({ draw, redraw });

    const drawRequest = new Request(`http://localhost:3000/api/groups/${GROUP_ID}/draw`, {
      method: 'POST',
    });
    const drawResponse = await drawPOST(drawRequest, {
      params: Promise.resolve({ groupId: GROUP_ID }),
    });
    expect(drawResponse.status).toBe(200);
    expect(draw).toHaveBeenCalledWith(drawRequest, GROUP_ID);

    const redrawRequest = new Request(`http://localhost:3000/api/groups/${GROUP_ID}/redraw`, {
      method: 'POST',
    });
    const redrawResponse = await redrawPOST(redrawRequest, {
      params: Promise.resolve({ groupId: GROUP_ID }),
    });
    expect(redrawResponse.status).toBe(200);
    expect(redraw).toHaveBeenCalledWith(redrawRequest, GROUP_ID);
  });
});
