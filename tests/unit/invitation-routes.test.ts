import { beforeEach, describe, expect, it, vi } from 'vitest';

const invitationRuntimeMocks = vi.hoisted(() => ({
  createRuntimeInvitationApi: vi.fn(),
}));
const deliveryRuntimeMocks = vi.hoisted(() => ({
  createRuntimeInviteDeliveryApi: vi.fn(),
}));

vi.mock('@/lib/invitations/route-runtime', () => invitationRuntimeMocks);
vi.mock('@/lib/invitations/delivery-route-runtime', () => deliveryRuntimeMocks);

import { POST as resolvePOST } from '@/app/api/invitation/resolve/route';
import { POST as acceptPOST } from '@/app/api/invitation/accept/route';
import { POST as sendInvitePOST } from '@/app/api/groups/[groupId]/participants/[participantId]/send-invite/route';

const GROUP_ID = '20000000-0000-4000-8000-000000000001';
const P1 = '30000000-0000-4000-8000-000000000001';

beforeEach(() => {
  invitationRuntimeMocks.createRuntimeInvitationApi.mockReset();
  deliveryRuntimeMocks.createRuntimeInviteDeliveryApi.mockReset();
});

describe('invitation route runtime initialization', () => {
  it('returns generic JSON errors and no-store policy when runtime initialization throws', async () => {
    invitationRuntimeMocks.createRuntimeInvitationApi.mockImplementation(() => {
      throw new Error('Invalid environment configuration: INVITE_TOKEN_SECRET required');
    });

    for (const handler of [resolvePOST, acceptPOST]) {
      const request = new Request('http://localhost:3000/api/invitation/resolve', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: 'A'.repeat(43) }),
      });
      const response = await handler(request);
      const text = await response.text();
      expect(response.status).toBe(500);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(JSON.parse(text)).toEqual({
        error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' },
      });
      expect(text).not.toContain('INVITE_TOKEN_SECRET');
    }
  });

  it('delegates resolve/accept to the runtime handler when initialization succeeds', async () => {
    const resolve = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    const accept = vi.fn(async () => new Response('{"accepted":true}', { status: 200 }));
    invitationRuntimeMocks.createRuntimeInvitationApi.mockReturnValue({ resolve, accept });

    const resolveRequest = new Request('http://localhost:3000/api/invitation/resolve', {
      method: 'POST',
    });
    const resolveResponse = await resolvePOST(resolveRequest);
    expect(resolve).toHaveBeenCalledWith(resolveRequest);
    expect(resolveResponse.status).toBe(200);

    const acceptRequest = new Request('http://localhost:3000/api/invitation/accept', {
      method: 'POST',
    });
    const acceptResponse = await acceptPOST(acceptRequest);
    expect(accept).toHaveBeenCalledWith(acceptRequest);
    expect(acceptResponse.status).toBe(200);
  });
});

describe('send-invite route runtime initialization', () => {
  it('sanitizes runtime initialization and param failures to no-store generic 500', async () => {
    deliveryRuntimeMocks.createRuntimeInviteDeliveryApi.mockImplementation(() => {
      throw new Error('Invalid environment configuration: RESEND_API_KEY secret detail');
    });
    const request = new Request(
      `http://localhost:3000/api/groups/${GROUP_ID}/participants/${P1}/send-invite`,
      { method: 'POST' },
    );
    const response = await sendInvitePOST(request, {
      params: Promise.resolve({ groupId: GROUP_ID, participantId: P1 }),
    });
    const text = await response.text();
    expect(response.status).toBe(500);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(JSON.parse(text)).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' },
    });
    expect(text).not.toContain('RESEND_API_KEY');
    expect(text).not.toContain('secret detail');

    deliveryRuntimeMocks.createRuntimeInviteDeliveryApi.mockReturnValue({
      send: vi.fn(),
    });
    const badParams = await sendInvitePOST(request, {
      params: Promise.reject(new Error('params failure detail')),
    });
    expect(badParams.status).toBe(500);
    expect((await badParams.json()).error.code).toBe('INTERNAL_ERROR');
  });

  it('awaits params and delegates to the runtime delivery handler', async () => {
    const send = vi.fn(async () => new Response('{"sent":true}', { status: 200 }));
    deliveryRuntimeMocks.createRuntimeInviteDeliveryApi.mockReturnValue({ send });
    const request = new Request(
      `http://localhost:3000/api/groups/${GROUP_ID}/participants/${P1}/send-invite`,
      { method: 'POST' },
    );
    const response = await sendInvitePOST(request, {
      params: Promise.resolve({ groupId: GROUP_ID, participantId: P1 }),
    });
    expect(send).toHaveBeenCalledWith(request, GROUP_ID, P1);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sent: true });
  });
});
