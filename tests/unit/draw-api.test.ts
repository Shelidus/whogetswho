import { describe, expect, it } from 'vitest';
import { createGroupDrawApiHandlers, MAX_GROUP_DRAW_REQUEST_BYTES } from '@/lib/groups/draw-api';
import type { GroupDrawOutcome, GroupDrawStore, GroupRedrawOutcome } from '@/lib/groups/draw-types';
import type { SessionUser } from '@/lib/auth/session';

const OWNER_ID = '10000000-0000-4000-8000-000000000001';
const GROUP_ID = '20000000-0000-4000-8000-000000000001';
const P1 = '30000000-0000-4000-8000-000000000001';
const P2 = '30000000-0000-4000-8000-000000000002';
const APP_ORIGIN = 'https://planner.example.test';
const NOW = new Date('2026-12-23T12:00:00.000Z');

function createMemoryDrawStore() {
  let drawCalls = 0;
  let redrawCalls = 0;
  let lastDrawArgs: { groupId: string; organiserUserId: string } | null = null;
  let lastRedrawArgs: { groupId: string; organiserUserId: string } | null = null;
  let drawOutcome: GroupDrawOutcome = {
    status: 'drawn',
    drawnAt: NOW,
    count: 4,
  };
  let redrawOutcome: GroupRedrawOutcome = {
    status: 'drawn',
    drawRound: 2,
  };
  let drawFailure: Error | null = null;
  let redrawFailure: Error | null = null;

  const store: GroupDrawStore = {
    async drawGroup(groupId, organiserUserId) {
      drawCalls += 1;
      lastDrawArgs = { groupId, organiserUserId };
      if (drawFailure) {
        const error = drawFailure;
        drawFailure = null;
        throw error;
      }
      return drawOutcome;
    },
    async redrawGroup(groupId, organiserUserId) {
      redrawCalls += 1;
      lastRedrawArgs = { groupId, organiserUserId };
      if (redrawFailure) {
        const error = redrawFailure;
        redrawFailure = null;
        throw error;
      }
      return redrawOutcome;
    },
  };

  return {
    store,
    getDrawCalls: () => drawCalls,
    getRedrawCalls: () => redrawCalls,
    getLastDrawArgs: () => lastDrawArgs,
    getLastRedrawArgs: () => lastRedrawArgs,
    setDrawOutcome(outcome: GroupDrawOutcome) {
      drawOutcome = outcome;
    },
    setRedrawOutcome(outcome: GroupRedrawOutcome) {
      redrawOutcome = outcome;
    },
    failNextDraw(message: string) {
      drawFailure = new Error(message);
    },
    failNextRedraw(message: string) {
      redrawFailure = new Error(message);
    },
  };
}

function makeUser(id = OWNER_ID): SessionUser {
  return {
    id,
    email: 'organiser@example.com',
    displayName: 'Organiser',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
}

function makeRequest(
  action: 'draw' | 'redraw',
  options: {
    groupId?: string;
    body?: unknown;
    rawBody?: string;
    origin?: string | null;
  } = {},
) {
  const headers = new Headers();
  if (options.body !== undefined || options.rawBody !== undefined) {
    headers.set('content-type', 'application/json');
  }
  if (options.origin !== null) headers.set('origin', options.origin ?? APP_ORIGIN);
  const defaultBody = action === 'draw' ? {} : { confirmReset: true };
  return new Request(`${APP_ORIGIN}/api/groups/${options.groupId ?? GROUP_ID}/${action}`, {
    method: 'POST',
    headers,
    ...(options.rawBody !== undefined
      ? { body: options.rawBody }
      : options.body !== undefined || action === 'draw'
        ? { body: JSON.stringify(options.body ?? defaultBody) }
        : { body: JSON.stringify(defaultBody) }),
  });
}

function makeHandlers(
  store: GroupDrawStore,
  options: {
    user?: SessionUser | null;
    authenticate?: (request: Request) => Promise<SessionUser | null>;
  } = {},
) {
  const user = options.user === undefined ? makeUser() : options.user;
  return createGroupDrawApiHandlers({
    store,
    appOrigin: APP_ORIGIN,
    authenticate: options.authenticate ?? (async () => user),
  });
}

describe('group draw API', () => {
  it('draws without exposing assignments or participant mappings', async () => {
    const memory = createMemoryDrawStore();
    memory.setDrawOutcome({
      status: 'drawn',
      drawnAt: NOW,
      count: 4,
      assignments: [{ giverId: P1, receiverId: P2 }],
      giverId: P1,
      receiverId: P2,
    } as GroupDrawOutcome);
    const handlers = makeHandlers(memory.store);

    const response = await handlers.draw(makeRequest('draw'), GROUP_ID);
    const body = await response.json();
    const text = JSON.stringify(body);

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(body).toEqual({
      status: 'drawn',
      drawnAt: NOW.toISOString(),
      count: 4,
    });
    expect(Object.keys(body).sort()).toEqual(['count', 'drawnAt', 'status']);
    expect(memory.getDrawCalls()).toBe(1);
    expect(memory.getLastDrawArgs()).toEqual({
      groupId: GROUP_ID,
      organiserUserId: OWNER_ID,
    });
    expect(text).not.toContain('assignments');
    expect(text).not.toContain('giverId');
    expect(text).not.toContain('receiverId');
    expect(text).not.toContain(P1);
    expect(text).not.toContain(P2);
    expect(text).not.toContain('notifyParticipants');
  });

  it('redraws only with strict confirmation and exposes only status and drawRound', async () => {
    const memory = createMemoryDrawStore();
    memory.setRedrawOutcome({
      status: 'drawn',
      drawRound: 2,
      assignments: [{ giverId: P1, receiverId: P2 }],
    } as GroupRedrawOutcome);
    const handlers = makeHandlers(memory.store);

    const response = await handlers.redraw(
      makeRequest('redraw', { body: { confirmReset: true } }),
      GROUP_ID,
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(body).toEqual({ status: 'drawn', drawRound: 2 });
    expect(memory.getRedrawCalls()).toBe(1);
    expect(memory.getLastRedrawArgs()).toEqual({
      groupId: GROUP_ID,
      organiserUserId: OWNER_ID,
    });
    expect(JSON.stringify(body)).not.toContain('assignments');
    expect(JSON.stringify(body)).not.toContain(P1);
  });

  it('requires authentication and same-origin requests before validation or store writes', async () => {
    const unauthenticatedMemory = createMemoryDrawStore();
    const unauthenticated = await makeHandlers(unauthenticatedMemory.store, {
      user: null,
    }).draw(makeRequest('draw', { rawBody: '{"broken":' }), GROUP_ID);
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.get('cache-control')).toBe('private, no-store');
    expect((await unauthenticated.json()).error.code).toBe('UNAUTHENTICATED');
    expect(unauthenticatedMemory.getDrawCalls()).toBe(0);

    const crossOriginMemory = createMemoryDrawStore();
    const crossOrigin = await makeHandlers(crossOriginMemory.store).redraw(
      makeRequest('redraw', { origin: 'https://attacker.example' }),
      GROUP_ID,
    );
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.headers.get('cache-control')).toBe('private, no-store');
    expect((await crossOrigin.json()).error.code).toBe('FORBIDDEN_ORIGIN');
    expect(crossOriginMemory.getRedrawCalls()).toBe(0);
  });

  it('rejects invalid group IDs, malformed JSON, oversized bodies, and unknown fields', async () => {
    const memory = createMemoryDrawStore();
    const handlers = makeHandlers(memory.store);

    const invalidId = await handlers.draw(makeRequest('draw'), 'not-a-uuid');
    expect(invalidId.status).toBe(400);
    expect((await invalidId.json()).error.code).toBe('INVALID_GROUP_ID');
    expect(memory.getDrawCalls()).toBe(0);

    const malformedDraw = await handlers.draw(
      makeRequest('draw', { rawBody: '{"type":' }),
      GROUP_ID,
    );
    expect(malformedDraw.status).toBe(400);
    expect((await malformedDraw.json()).error.code).toBe('INVALID_JSON');

    const malformedRedraw = await handlers.redraw(
      makeRequest('redraw', { rawBody: '{"confirmReset":' }),
      GROUP_ID,
    );
    expect(malformedRedraw.status).toBe(400);
    expect((await malformedRedraw.json()).error.code).toBe('INVALID_JSON');

    const oversized = await handlers.draw(
      makeRequest('draw', {
        rawBody: JSON.stringify({ padding: 'x'.repeat(MAX_GROUP_DRAW_REQUEST_BYTES + 100) }),
      }),
      GROUP_ID,
    );
    expect(oversized.status).toBe(400);
    expect(oversized.headers.get('cache-control')).toBe('private, no-store');
    const oversizedBody = await oversized.json();
    expect(oversizedBody.error.code).toBe('VALIDATION_ERROR');
    expect(oversizedBody.error.fieldErrors._root).toBeDefined();

    const invalidDrawPayloads: unknown[] = [{ notifyParticipants: true }, { unexpected: true }, []];
    for (const payload of invalidDrawPayloads) {
      const response = await handlers.draw(makeRequest('draw', { body: payload }), GROUP_ID);
      expect(response.status).toBe(400);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect((await response.json()).error.code).toBe('VALIDATION_ERROR');
    }

    const drawWithNotify = await handlers.draw(
      makeRequest('draw', { body: { notifyParticipants: false } }),
      GROUP_ID,
    );
    expect(drawWithNotify.status).toBe(400);
    const drawWithNotifyBody = await drawWithNotify.json();
    expect(drawWithNotifyBody.error.code).toBe('VALIDATION_ERROR');
    expect(drawWithNotifyBody.error.fieldErrors._root).toBeDefined();

    const invalidRedrawPayloads: Array<{ payload: unknown; field: string }> = [
      { payload: {}, field: 'confirmReset' },
      { payload: { confirmReset: false }, field: 'confirmReset' },
      { payload: { confirmReset: 'true' }, field: 'confirmReset' },
      {
        payload: { confirmReset: true, notifyParticipants: true },
        field: '_root',
      },
      { payload: { confirmReset: true, extra: true }, field: '_root' },
      { payload: [], field: '_root' },
    ];
    for (const { payload, field } of invalidRedrawPayloads) {
      const response = await handlers.redraw(makeRequest('redraw', { body: payload }), GROUP_ID);
      expect(response.status).toBe(400);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      const body = await response.json();
      expect(body.error.code).toBe('VALIDATION_ERROR');
      expect(body.error.fieldErrors[field]).toBeDefined();
    }

    expect(memory.getDrawCalls()).toBe(0);
    expect(memory.getRedrawCalls()).toBe(0);
  });

  it.each([
    ['group_not_found', 404, 'GROUP_NOT_FOUND'],
    ['group_invalid_settings', 400, 'GROUP_INVALID_SETTINGS'],
    ['group_already_drawn', 409, 'GROUP_ALREADY_DRAWN'],
    ['group_not_editable', 409, 'GROUP_NOT_EDITABLE'],
  ] as const)('maps draw outcome %s to %i %s', async (status, httpStatus, code) => {
    const memory = createMemoryDrawStore();
    memory.setDrawOutcome({ status } as GroupDrawOutcome);
    const handlers = makeHandlers(memory.store);

    const response = await handlers.draw(makeRequest('draw'), GROUP_ID);
    const body = await response.json();

    expect(response.status).toBe(httpStatus);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(body.error.code).toBe(code);
    expect(JSON.stringify(body)).not.toContain('assignments');
  });

  it.each([
    ['group_not_found', 404, 'GROUP_NOT_FOUND'],
    ['group_invalid_settings', 400, 'GROUP_INVALID_SETTINGS'],
    ['group_not_drawn', 409, 'GROUP_NOT_DRAWN'],
    ['group_not_editable', 409, 'GROUP_NOT_EDITABLE'],
  ] as const)('maps redraw outcome %s to %i %s', async (status, httpStatus, code) => {
    const memory = createMemoryDrawStore();
    memory.setRedrawOutcome({ status } as GroupRedrawOutcome);
    const handlers = makeHandlers(memory.store);

    const response = await handlers.redraw(makeRequest('redraw'), GROUP_ID);
    const body = await response.json();

    expect(response.status).toBe(httpStatus);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(body.error.code).toBe(code);
    expect(JSON.stringify(body)).not.toContain('assignments');
  });

  it('returns the direct feasibility body for infeasible draw and redraw without assignment data', async () => {
    const feasibility = {
      feasible: false as const,
      participantCount: 2,
      maxMatchingSize: 0,
      code: 'GROUP_TOO_SMALL' as const,
      reason: 'At least 3 active participants are required (received 2).',
    };
    const memory = createMemoryDrawStore();
    const handlers = makeHandlers(memory.store);

    memory.setDrawOutcome({ status: 'infeasible', result: feasibility });
    const drawResponse = await handlers.draw(makeRequest('draw'), GROUP_ID);
    const drawBody = await drawResponse.json();
    expect(drawResponse.status).toBe(422);
    expect(drawResponse.headers.get('cache-control')).toBe('private, no-store');
    expect(drawBody).toEqual({
      feasible: false,
      reason: feasibility.reason,
      code: 'GROUP_TOO_SMALL',
    });
    expect(drawBody.participantCount).toBeUndefined();
    expect(drawBody.maxMatchingSize).toBeUndefined();
    expect(JSON.stringify(drawBody)).not.toContain('assignments');

    memory.setRedrawOutcome({ status: 'infeasible', result: feasibility });
    const redrawResponse = await handlers.redraw(makeRequest('redraw'), GROUP_ID);
    const redrawBody = await redrawResponse.json();
    expect(redrawResponse.status).toBe(422);
    expect(redrawResponse.headers.get('cache-control')).toBe('private, no-store');
    expect(redrawBody).toEqual({
      feasible: false,
      reason: feasibility.reason,
      code: 'GROUP_TOO_SMALL',
    });
  });

  it('returns generic 500 errors without leaking database or assignment details', async () => {
    const memory = createMemoryDrawStore();
    memory.failNextDraw('database failure near giver_id=secret assignment');
    const handlers = makeHandlers(memory.store);

    const drawResponse = await handlers.draw(makeRequest('draw'), GROUP_ID);
    const drawText = await drawResponse.text();
    expect(drawResponse.status).toBe(500);
    expect(drawResponse.headers.get('cache-control')).toBe('private, no-store');
    expect(JSON.parse(drawText)).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'The request could not be completed.',
      },
    });
    expect(drawText).not.toContain('database');
    expect(drawText).not.toContain('giver_id');
    expect(drawText).not.toContain(P1);

    memory.failNextRedraw('database failure near receiver_id=secret assignment');
    const redrawResponse = await handlers.redraw(makeRequest('redraw'), GROUP_ID);
    const redrawText = await redrawResponse.text();
    expect(redrawResponse.status).toBe(500);
    expect(redrawResponse.headers.get('cache-control')).toBe('private, no-store');
    expect(JSON.parse(redrawText)).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'The request could not be completed.',
      },
    });
    expect(redrawText).not.toContain('database');
    expect(redrawText).not.toContain('receiver_id');
    expect(redrawText).not.toContain(P2);
  });
});
