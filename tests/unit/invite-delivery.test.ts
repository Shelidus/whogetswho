import { describe, expect, it } from 'vitest';
import {
  createInviteDeliveryApiHandlers,
  INVITE_SEND_RATE_LIMIT,
  MAX_INVITE_SEND_REQUEST_BYTES,
  type InviteDeliveryApiDependencies,
} from '@/lib/invitations/delivery-api';
import { sendInvitationEmail } from '@/lib/invitations/delivery-service';
import {
  InviteDeliveryServiceError,
  type InviteDeliveryRecordInput,
  type InviteDeliveryStore,
  type PrepareInviteDeliveryOutcome,
} from '@/lib/invitations/delivery-types';
import type { GeneratedTokenPair } from '@/lib/auth/tokens';
import type { RateLimitStore } from '@/lib/auth/rate-limit';
import type { SessionUser } from '@/lib/auth/session';
import type { EmailMessage, MailProvider, SendEmailResult } from '@/lib/mail/provider';

const APP_ORIGIN = 'https://planner.example.test';
const SECRET = 'i'.repeat(64);
const OWNER_ID = '10000000-0000-4000-8000-000000000001';
const GROUP_ID = '20000000-0000-4000-8000-000000000001';
const P1 = '30000000-0000-4000-8000-000000000001';
const RAW_TOKEN = 'A'.repeat(43);
const TOKEN_HASH = 'b'.repeat(64);

function fixedTokenPair(): GeneratedTokenPair {
  return { token: RAW_TOKEN, tokenHash: TOKEN_HASH };
}

const TARGET = {
  groupId: GROUP_ID,
  groupTitle: 'Office Secret Santa',
  groupOccasion: 'Secret Santa',
  groupEventDate: '2026-12-25',
  groupType: 'draw' as const,
  groupStatus: 'open' as const,
  participantId: P1,
  participantName: 'Sam',
  participantEmail: 'sam@example.com',
};

function makeUser(): SessionUser {
  return {
    id: OWNER_ID,
    email: 'organiser@example.com',
    displayName: 'Organiser',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
}

function createMemoryDeliveryStore(outcome?: PrepareInviteDeliveryOutcome) {
  const events: string[] = [];
  const rotations: Array<{
    groupId: string;
    organiserUserId: string;
    participantId: string;
    inviteTokenHash: string;
  }> = [];
  const records: InviteDeliveryRecordInput[] = [];
  let nextOutcome: PrepareInviteDeliveryOutcome = outcome ?? {
    status: 'ready',
    target: TARGET,
  };
  let rotateError: Error | null = null;
  let recordError: Error | null = null;

  const store: InviteDeliveryStore = {
    async rotateTokenForDelivery(
      groupId,
      organiserUserId,
      participantId,
      inviteTokenHash,
    ): Promise<PrepareInviteDeliveryOutcome> {
      events.push('rotate');
      rotations.push({ groupId, organiserUserId, participantId, inviteTokenHash });
      if (rotateError) throw rotateError;
      return nextOutcome;
    },
    async recordDelivery(record) {
      events.push('record');
      records.push(record);
      if (recordError) throw recordError;
    },
  };

  return {
    store,
    events,
    rotations,
    records,
    setOutcome(value: PrepareInviteDeliveryOutcome) {
      nextOutcome = value;
    },
    failNextRotate(error: Error) {
      rotateError = error;
    },
    failNextRecord(error: Error) {
      recordError = error;
    },
  };
}

function createMemoryMailProvider(
  options: {
    result?: SendEmailResult;
    fail?: Error;
  } = {},
) {
  const events: string[] = [];
  const messages: EmailMessage[] = [];
  let fail = options.fail ?? null;
  const provider: MailProvider = {
    async send(message) {
      events.push('send');
      messages.push(message);
      if (fail) throw fail;
      return options.result ?? { id: 'msg-123', provider: 'mailpit' };
    },
  };
  return {
    provider,
    events,
    messages,
    setFail(error: Error | null) {
      fail = error;
    },
  };
}

function createMemoryRateLimitStore() {
  const entries = new Map<string, { count: number; windowResetAt: Date }>();
  const keys: string[] = [];
  const store: RateLimitStore = {
    async increment(key, windowSeconds, now) {
      keys.push(key);
      const existing = entries.get(key);
      if (!existing || existing.windowResetAt.getTime() <= now.getTime()) {
        const next = { count: 1, windowResetAt: new Date(now.getTime() + windowSeconds * 1000) };
        entries.set(key, next);
        return { ...next };
      }
      const next = { count: existing.count + 1, windowResetAt: existing.windowResetAt };
      entries.set(key, next);
      return { ...next };
    },
    async releaseOne(key, now) {
      const existing = entries.get(key);
      if (existing && existing.windowResetAt.getTime() > now.getTime()) {
        entries.set(key, { ...existing, count: Math.max(existing.count - 1, 0) });
      }
    },
  };
  return { store, keys };
}

function makeRequest(options: {
  url?: string;
  tokenOrigin?: string;
  body?: unknown;
  rawBody?: string;
  method?: string;
} = {}) {
  const headers = new Headers();
  if (options.body !== undefined || options.rawBody !== undefined) {
    headers.set('content-type', 'application/json');
  }
  headers.set('origin', options.tokenOrigin ?? APP_ORIGIN);
  return new Request(
    options.url ?? `${APP_ORIGIN}/api/groups/${GROUP_ID}/participants/${P1}/send-invite`,
    {
      method: options.method ?? 'POST',
      headers,
      body:
        options.rawBody ??
        (options.body !== undefined ? JSON.stringify(options.body) : JSON.stringify({})),
    },
  );
}

describe('sendInvitationEmail rotate-then-send service', () => {
  it('commits the rotated hash before sending and records metadata only', async () => {
    const memory = createMemoryDeliveryStore();
    const mail = createMemoryMailProvider();
    const combinedEvents: string[] = [];
    const originalRotate = memory.store.rotateTokenForDelivery.bind(memory.store);
    memory.store.rotateTokenForDelivery = async (...args) => {
      combinedEvents.push('rotate');
      return originalRotate(...args);
    };
    const originalSend = mail.provider.send.bind(mail.provider);
    mail.provider.send = async (message) => {
      combinedEvents.push('send');
      return originalSend(message);
    };
    const originalRecord = memory.store.recordDelivery.bind(memory.store);
    memory.store.recordDelivery = async (record) => {
      combinedEvents.push('record');
      return originalRecord(record);
    };

    const result = await sendInvitationEmail(
      memory.store,
      mail.provider,
      'mailpit',
      { groupId: GROUP_ID, organiserUserId: OWNER_ID, participantId: P1 },
      {
        inviteTokenSecret: SECRET,
        appOrigin: APP_ORIGIN,
        createInviteToken: fixedTokenPair,
      },
    );

    expect(result).toEqual({ sent: true });
    expect(combinedEvents).toEqual(['rotate', 'send', 'record']);
    expect(memory.rotations).toEqual([
      {
        groupId: GROUP_ID,
        organiserUserId: OWNER_ID,
        participantId: P1,
        inviteTokenHash: TOKEN_HASH,
      },
    ]);
    expect(mail.messages).toHaveLength(1);
    const message = mail.messages[0]!;
    expect(message.to).toBe('sam@example.com');
    expect(message.subject).toBe("You're invited to Office Secret Santa");
    expect(message.text).toContain(`${APP_ORIGIN}/i#${RAW_TOKEN}`);
    expect(message.html).toContain(`href="${APP_ORIGIN}/i#${RAW_TOKEN}"`);
    expect(memory.records).toEqual([
      {
        groupId: GROUP_ID,
        participantId: P1,
        status: 'sent',
        provider: 'mailpit',
        providerMessageId: 'msg-123',
        errorCode: null,
      },
    ]);
    const persisted = JSON.stringify({ records: memory.records, result });
    expect(persisted).not.toContain(RAW_TOKEN);
    expect(persisted).not.toContain(TOKEN_HASH);
    expect(persisted).not.toContain('sam@example.com');
    expect(persisted).not.toContain('/i#');
    expect(Object.keys(memory.records[0]!).sort()).toEqual([
      'errorCode',
      'groupId',
      'participantId',
      'provider',
      'providerMessageId',
      'status',
    ]);
  });

  it.each([
    ['group_not_found', 404, 'Group not found.'],
    ['group_not_editable', 409, 'Archived groups cannot send invitations.'],
    ['participant_not_found', 404, 'Participant not found.'],
    [
      'participant_no_email',
      409,
      'Add an email address for this participant before sending an invitation.',
    ],
  ] as const)(
    'stops before mail/record when store outcome is %s',
    async (status, _httpStatus, message) => {
      const memory = createMemoryDeliveryStore({ status });
      const mail = createMemoryMailProvider();
      await expect(
        sendInvitationEmail(
          memory.store,
          mail.provider,
          'mailpit',
          { groupId: GROUP_ID, organiserUserId: OWNER_ID, participantId: P1 },
          {
            inviteTokenSecret: SECRET,
            appOrigin: APP_ORIGIN,
            createInviteToken: fixedTokenPair,
          },
        ),
      ).rejects.toMatchObject({
        name: 'InviteDeliveryServiceError',
        message,
      });
      expect(mail.messages).toHaveLength(0);
      expect(memory.records).toHaveLength(0);
    },
  );

  it('records a failed metadata row once, never retries, and sanitizes the failure error', async () => {
    const memory = createMemoryDeliveryStore();
    const rawProviderError = new Error(
      `SMTP rejected sam@example.com with token ${RAW_TOKEN} at ${APP_ORIGIN}/i#${RAW_TOKEN}`,
    );
    const mail = createMemoryMailProvider({ fail: rawProviderError });

    let thrown: unknown;
    try {
      await sendInvitationEmail(
        memory.store,
        mail.provider,
        'resend',
        { groupId: GROUP_ID, organiserUserId: OWNER_ID, participantId: P1 },
        {
          inviteTokenSecret: SECRET,
          appOrigin: APP_ORIGIN,
          createInviteToken: fixedTokenPair,
        },
      );
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(InviteDeliveryServiceError);
    expect(thrown).toMatchObject({ code: 'INVITE_DELIVERY_FAILED' });
    expect(memory.rotations).toHaveLength(1);
    expect(mail.messages).toHaveLength(1);
    expect(memory.records).toEqual([
      {
        groupId: GROUP_ID,
        participantId: P1,
        status: 'failed',
        provider: 'resend',
        providerMessageId: null,
        errorCode: 'MAIL_PROVIDER_ERROR',
      },
    ]);
    const failureText = JSON.stringify({
      message: (thrown as Error).message,
      records: memory.records,
    });
    expect(failureText).not.toContain(RAW_TOKEN);
    expect(failureText).not.toContain('sam@example.com');
    expect(failureText).not.toContain('/i#');
    expect(failureText).not.toContain('SMTP rejected');
    expect((thrown as Error).message).toContain('previous link has been revoked');
  });

  it('treats metadata insert failure after delivery as success and still reports delivery failure after send failure', async () => {
    const sentMemory = createMemoryDeliveryStore();
    const sentMail = createMemoryMailProvider();
    sentMemory.failNextRecord(new Error('metadata insert failed'));
    await expect(
      sendInvitationEmail(
        sentMemory.store,
        sentMail.provider,
        'mailpit',
        { groupId: GROUP_ID, organiserUserId: OWNER_ID, participantId: P1 },
        {
          inviteTokenSecret: SECRET,
          appOrigin: APP_ORIGIN,
          createInviteToken: fixedTokenPair,
        },
      ),
    ).resolves.toEqual({ sent: true });
    expect(sentMail.messages).toHaveLength(1);

    const failedMemory = createMemoryDeliveryStore();
    failedMemory.failNextRecord(new Error('metadata insert failed'));
    const failedMail = createMemoryMailProvider({ fail: new Error('provider down') });
    await expect(
      sendInvitationEmail(
        failedMemory.store,
        failedMail.provider,
        'mailpit',
        { groupId: GROUP_ID, organiserUserId: OWNER_ID, participantId: P1 },
        {
          inviteTokenSecret: SECRET,
          appOrigin: APP_ORIGIN,
          createInviteToken: fixedTokenPair,
        },
      ),
    ).rejects.toMatchObject({ code: 'INVITE_DELIVERY_FAILED' });
    expect(failedMail.messages).toHaveLength(1);
  });

  it('propagates rotation failures without sending or recording', async () => {
    const memory = createMemoryDeliveryStore();
    memory.failNextRotate(new Error('transaction failed'));
    const mail = createMemoryMailProvider();
    await expect(
      sendInvitationEmail(
        memory.store,
        mail.provider,
        'mailpit',
        { groupId: GROUP_ID, organiserUserId: OWNER_ID, participantId: P1 },
        {
          inviteTokenSecret: SECRET,
          appOrigin: APP_ORIGIN,
          createInviteToken: fixedTokenPair,
        },
      ),
    ).rejects.toThrow('transaction failed');
    expect(mail.messages).toHaveLength(0);
    expect(memory.records).toHaveLength(0);
  });

  it('validates the token secret and app origin before touching the store', async () => {
    const memory = createMemoryDeliveryStore();
    const mail = createMemoryMailProvider();
    await expect(
      sendInvitationEmail(
        memory.store,
        mail.provider,
        'mailpit',
        { groupId: GROUP_ID, organiserUserId: OWNER_ID, participantId: P1 },
        { inviteTokenSecret: 'short', appOrigin: APP_ORIGIN, createInviteToken: fixedTokenPair },
      ),
    ).rejects.toThrow('Invite token secret is not configured.');
    expect(memory.rotations).toHaveLength(0);

    await expect(
      sendInvitationEmail(
        memory.store,
        mail.provider,
        'mailpit',
        { groupId: GROUP_ID, organiserUserId: OWNER_ID, participantId: P1 },
        {
          inviteTokenSecret: SECRET,
          appOrigin: 'https://planner.example.test/path',
          createInviteToken: fixedTokenPair,
        },
      ),
    ).rejects.toThrow();
    expect(memory.rotations).toHaveLength(0);
  });
});

function makeHandlers(
  options: {
    store?: InviteDeliveryStore;
    mailProvider?: MailProvider;
    user?: SessionUser | null;
    authenticate?: InviteDeliveryApiDependencies['authenticate'];
    rateLimitStore?: RateLimitStore;
    now?: () => Date;
  } = {},
) {
  const memory = createMemoryDeliveryStore();
  const mail = createMemoryMailProvider();
  const user = options.user === undefined ? makeUser() : options.user;
  const rateLimitStore = options.rateLimitStore ?? createMemoryRateLimitStore().store;
  const handlers = createInviteDeliveryApiHandlers({
    store: options.store ?? memory.store,
    mailProvider: options.mailProvider ?? mail.provider,
    providerName: 'mailpit',
    appOrigin: APP_ORIGIN,
    inviteTokenSecret: SECRET,
    rateLimitStore,
    authenticate: options.authenticate ?? (async () => user),
    now: options.now ?? (() => new Date('2026-12-23T12:00:00.000Z')),
    createInviteToken: fixedTokenPair,
  });
  return { handlers, memory, mail };
}

describe('POST /api/groups/:groupId/participants/:participantId/send-invite', () => {
  it('rotates, sends, records metadata, and returns only { sent: true }', async () => {
    const { handlers, memory, mail } = makeHandlers();
    const response = await handlers.send(
      makeRequest({ body: {} }),
      GROUP_ID,
      P1,
    );
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(JSON.parse(text)).toEqual({ sent: true });
    expect(text).not.toContain('inviteUrl');
    expect(text).not.toContain('/i#');
    expect(text).not.toContain(RAW_TOKEN);
    expect(text).not.toContain('sam@example.com');
    expect(memory.rotations).toHaveLength(1);
    expect(mail.messages).toHaveLength(1);
    expect(memory.records[0]?.status).toBe('sent');
    expect(MAX_INVITE_SEND_REQUEST_BYTES).toBe(1024);
  });

  it('enforces authentication, same-origin, UUID validation, strict JSON bodies, and body size caps', async () => {
    const { handlers, memory, mail } = makeHandlers({ user: null });
    const unauthenticated = await handlers.send(makeRequest({ body: {} }), GROUP_ID, P1);
    expect(unauthenticated.status).toBe(401);
    expect((await unauthenticated.json()).error.code).toBe('UNAUTHENTICATED');
    expect(unauthenticated.headers.get('cache-control')).toBe('private, no-store');

    const authed = makeHandlers().handlers;
    const crossOrigin = await authed.send(
      makeRequest({ body: {}, tokenOrigin: 'https://attacker.example' }),
      GROUP_ID,
      P1,
    );
    expect(crossOrigin.status).toBe(403);
    expect((await crossOrigin.json()).error.code).toBe('FORBIDDEN_ORIGIN');

    const invalidGroup = await authed.send(makeRequest({ body: {} }), 'bad-id', P1);
    expect(invalidGroup.status).toBe(400);
    expect((await invalidGroup.json()).error.code).toBe('INVALID_GROUP_ID');

    const invalidParticipant = await authed.send(makeRequest({ body: {} }), GROUP_ID, 'bad-id');
    expect(invalidParticipant.status).toBe(400);
    expect((await invalidParticipant.json()).error.code).toBe('INVALID_PARTICIPANT_ID');

    const malformed = await authed.send(makeRequest({ rawBody: '{"x":' }), GROUP_ID, P1);
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.code).toBe('INVALID_JSON');

    const extraField = await authed.send(
      makeRequest({ body: { anything: 'unexpected' } }),
      GROUP_ID,
      P1,
    );
    expect(extraField.status).toBe(400);
    expect((await extraField.json()).error.code).toBe('VALIDATION_ERROR');

    const oversized = await authed.send(
      makeRequest({ rawBody: JSON.stringify({ pad: 'x'.repeat(2000) }) }),
      GROUP_ID,
      P1,
    );
    expect(oversized.status).toBe(400);
    expect((await oversized.json()).error.fieldErrors._root).toBeDefined();

    expect(memory.rotations).toHaveLength(0);
    expect(mail.messages).toHaveLength(0);
  });

  it('maps precondition failures to safe statuses and reports linkReplaced on provider failure', async () => {
    const cases: Array<{
      outcome: PrepareInviteDeliveryOutcome;
      status: number;
      code: string;
    }> = [
      { outcome: { status: 'group_not_found' }, status: 404, code: 'GROUP_NOT_FOUND' },
      { outcome: { status: 'group_not_editable' }, status: 409, code: 'GROUP_NOT_EDITABLE' },
      { outcome: { status: 'participant_not_found' }, status: 404, code: 'PARTICIPANT_NOT_FOUND' },
      { outcome: { status: 'participant_no_email' }, status: 409, code: 'PARTICIPANT_NO_EMAIL' },
    ];
    for (const entry of cases) {
      const memory = createMemoryDeliveryStore(entry.outcome);
      const { handlers } = makeHandlers({ store: memory.store });
      const response = await handlers.send(makeRequest({ body: {} }), GROUP_ID, P1);
      expect(response.status, entry.code).toBe(entry.status);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      const body = await response.json();
      expect(body.error.code).toBe(entry.code);
      expect(body.linkReplaced).toBeUndefined();
    }

    const memory = createMemoryDeliveryStore();
    const mail = createMemoryMailProvider({
      fail: new Error('provider says sam@example.com secret'),
    });
    const { handlers } = makeHandlers({ store: memory.store, mailProvider: mail.provider });
    const failed = await handlers.send(makeRequest({ body: {} }), GROUP_ID, P1);
    expect(failed.status).toBe(503);
    expect(failed.headers.get('cache-control')).toBe('private, no-store');
    const failedBody = await failed.json();
    expect(failedBody).toEqual({
      error: {
        code: 'INVITE_DELIVERY_FAILED',
        message: expect.stringContaining('previous link has been revoked'),
      },
      linkReplaced: true,
    });
    expect(JSON.stringify(failedBody)).not.toContain('sam@example.com');
    expect(JSON.stringify(failedBody)).not.toContain(RAW_TOKEN);
    expect(JSON.stringify(failedBody)).not.toContain('provider says');
  });

  it('returns generic 500 for unexpected store errors without leaking details', async () => {
    const store: InviteDeliveryStore = {
      async rotateTokenForDelivery() {
        throw new Error('database relation invite_deliveries secret detail');
      },
      async recordDelivery() {},
    };
    const { handlers } = makeHandlers({ store });
    const response = await handlers.send(makeRequest({ body: {} }), GROUP_ID, P1);
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' },
    });
    expect(JSON.stringify(body)).not.toContain('secret detail');
  });

  it('rate limits sends per authenticated user with Retry-After and resets after the window', async () => {
    const rateLimitStore = createMemoryRateLimitStore();
    let current = new Date('2026-12-23T12:00:00.000Z');
    const memory = createMemoryDeliveryStore();
    const mail = createMemoryMailProvider();
    const { handlers } = makeHandlers({
      store: memory.store,
      mailProvider: mail.provider,
      rateLimitStore: rateLimitStore.store,
      now: () => current,
    });

    for (let index = 0; index < INVITE_SEND_RATE_LIMIT; index += 1) {
      const response = await handlers.send(makeRequest({ body: {} }), GROUP_ID, P1);
      expect(response.status).toBe(200);
    }
    const limited = await handlers.send(makeRequest({ body: {} }), GROUP_ID, P1);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('900');
    expect(limited.headers.get('cache-control')).toBe('private, no-store');
    expect((await limited.json()).error.code).toBe('RATE_LIMITED');
    expect(mail.messages).toHaveLength(INVITE_SEND_RATE_LIMIT);
    expect(new Set(rateLimitStore.keys)).toEqual(new Set([`invite:send:user:${OWNER_ID}`]));

    current = new Date('2026-12-23T12:15:01.000Z');
    expect((await handlers.send(makeRequest({ body: {} }), GROUP_ID, P1)).status).toBe(200);
  });

  it('treats authenticate errors as sanitized internal errors rather than leaking details', async () => {
    const { handlers } = makeHandlers({
      authenticate: async () => {
        throw new Error('session store secret detail');
      },
    });
    const response = await handlers.send(makeRequest({ body: {} }), GROUP_ID, P1);
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(JSON.stringify(body)).not.toContain('secret detail');
  });
});
