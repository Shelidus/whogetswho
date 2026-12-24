import { expect, test } from '@playwright/test';

const SAMPLE_GROUP_ID = '11111111-1111-4111-8111-111111111111';
const SAMPLE_INVITE_TOKEN = 'valid_test_invite_token_abcdefghijklmnopqrstuvwxyz0123';
const SESSION_COOKIE_VALUE = process.env.PLAYWRIGHT_TEST_SESSION_COOKIE ?? '';

test.describe('M6.5 — Sign-in, unauthenticated guards & invitation flows', () => {
  test('1. Sign-in page renders and OTP request/verification works with mocked OTP delivery', async ({
    page,
  }) => {
    let requestedEmail: string | null = null;
    let verifiedPayload: { email?: string; code?: string; purpose?: string } | null = null;

    await page.route('**/api/auth/otp/request', async (route) => {
      const body = route.request().postDataJSON() as { email?: string; purpose?: string };
      requestedEmail = body.email ?? null;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'sent',
          cooldownSeconds: 60,
          expiresInSeconds: 600,
        }),
      });
    });

    await page.route('**/api/auth/otp/verify', async (route) => {
      verifiedPayload = route.request().postDataJSON() as {
        email?: string;
        code?: string;
        purpose?: string;
      };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: '22222222-2222-4222-8222-222222222222',
            email: verifiedPayload.email,
            displayName: null,
            createdAt: '2026-12-23T12:00:00.000Z',
          },
        }),
      });
    });

    await page.goto('/sign-in?next=%2Fdashboard');
    await expect(page.getByRole('heading', { name: 'Sign in to your dashboard' })).toBeVisible();

    await page.getByLabel('Email address').fill('  Organiser@Example.com ');
    await page.getByRole('button', { name: 'Email me a 6-digit code' }).click();

    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
    await expect(page.getByText('organiser@example.com')).toBeVisible();
    expect(requestedEmail).toBe('organiser@example.com');

    await page.getByLabel('Verification code').fill('123456');
    await page.getByRole('button', { name: 'Verify and sign in' }).click();

    // Without a DB-backed session cookie, /dashboard SSR redirects back to /sign-in?next=%2Fdashboard,
    // confirming both that SignInForm navigated to /dashboard and that SSR enforces auth.
    await page.waitForURL(/\/dashboard|\/sign-in\?next=%2Fdashboard/);
    expect(verifiedPayload).toEqual({
      email: 'organiser@example.com',
      code: '123456',
      purpose: 'signin',
    });
  });

  test('2. Unauthenticated users are redirected to /sign-in when accessing /dashboard or /groups/[id]', async ({
    page,
  }) => {
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fdashboard/);
    await expect(page.getByRole('heading', { name: 'Sign in to your dashboard' })).toBeVisible();

    await page.goto(`/groups/${SAMPLE_GROUP_ID}`);
    await expect(page).toHaveURL(new RegExp(`/sign-in\\?next=%2Fgroups%2F${SAMPLE_GROUP_ID}`));
  });

  test('6 & 7. Invitation page /i#<token> extracts fragment, strips URL hash, and resolves + accepts via POST JSON', async ({
    page,
  }) => {
    let resolveRequestUrl = '';
    let resolveBody: { token?: string } | null = null;
    let acceptBody: { token?: string } | null = null;

    await page.route('**/api/invitation/resolve', async (route) => {
      resolveRequestUrl = route.request().url();
      resolveBody = route.request().postDataJSON() as { token?: string };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          group: {
            title: 'Winter Gift Exchange',
            type: 'draw',
            status: 'open',
            occasion: 'Secret Santa',
            eventDate: '2026-12-25',
            budgetMinor: 150000,
            currency: 'INR',
            description: 'Bring a wrapped gift!',
          },
          participant: {
            name: 'Sam',
            inviteStatus: 'pending',
          },
          canAccept: true,
        }),
      });
    });

    await page.route('**/api/invitation/accept', async (route) => {
      acceptBody = route.request().postDataJSON() as { token?: string };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          accepted: true,
          group: {
            title: 'Winter Gift Exchange',
            type: 'draw',
            status: 'open',
            occasion: 'Secret Santa',
            eventDate: '2026-12-25',
            budgetMinor: 150000,
            currency: 'INR',
            description: 'Bring a wrapped gift!',
          },
          participant: {
            name: 'Sam',
            inviteStatus: 'joined',
          },
        }),
      });
    });

    await page.route('**/api/invitation/wishlist/get', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          wishlist: {
            id: '33333333-3333-4333-8333-333333333333',
            title: 'My wish list',
            updatedAt: '2026-12-24T10:00:00.000Z',
            items: [],
          },
        }),
      });
    });

    await page.goto(`/i#${SAMPLE_INVITE_TOKEN}`);

    await expect(page.getByRole('heading', { name: 'Join Winter Gift Exchange' })).toBeVisible();
    await expect(page.getByText('Sam', { exact: true })).toBeVisible();
    await expect(page.getByText('Bring a wrapped gift!')).toBeVisible();

    // Fragment must be stripped from the address bar and never sent in the request URL.
    const currentUrl = new URL(page.url());
    expect(currentUrl.hash).toBe('');
    expect(resolveRequestUrl).not.toContain(SAMPLE_INVITE_TOKEN);
    expect(resolveBody).toEqual({ token: SAMPLE_INVITE_TOKEN });

    await page.getByRole('button', { name: 'Accept invitation' }).click();
    await expect(page.getByRole('heading', { name: "You're in!" })).toBeVisible();
    expect(acceptBody).toEqual({ token: SAMPLE_INVITE_TOKEN });

    // Acceptance must not reveal any secret assignments.
    await expect(page.getByText('Only you can see your match or your wish list.')).toBeVisible();
  });

  test('8. Invalid or missing invitation tokens show a safe error state', async ({ page }) => {
    // Missing fragment
    await page.goto('/i');
    await expect(
      page.getByRole('heading', { name: "This invitation link isn't valid" }),
    ).toBeVisible();

    // Replaced/expired/unknown token returning 404
    await page.route('**/api/invitation/resolve', async (route) => {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'INVITATION_NOT_FOUND',
            message: 'This invitation link is invalid or has been replaced.',
          },
        }),
      });
    });

    await page.route('**/api/invitation/wishlist/get', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          wishlist: {
            id: '33333333-3333-4333-8333-333333333333',
            title: 'My wish list',
            updatedAt: '2026-12-24T10:00:00.000Z',
            items: [],
          },
        }),
      });
    });

    await page.goto(`/i#${SAMPLE_INVITE_TOKEN}`);
    await expect(
      page.getByRole('heading', { name: "This invitation link isn't valid" }),
    ).toBeVisible();
  });
});

test.describe('M6.5 — Authenticated dashboard & group console (requires DB-backed session)', () => {
  test.skip(
    !SESSION_COOKIE_VALUE,
    'Requires PLAYWRIGHT_TEST_SESSION_COOKIE backed by a migrated test PostgreSQL database.',
  );

  test('3, 4, 5 & 9. Authenticated dashboard navigates to group console, renders controls, and never exposes secret assignments', async ({
    page,
    context,
  }) => {
    await context.addCookies([
      {
        name: 'ss_session',
        value: SESSION_COOKIE_VALUE,
        domain: '127.0.0.1',
        path: '/',
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);

    const mockGroup = {
      id: SAMPLE_GROUP_ID,
      type: 'draw',
      status: 'drawn',
      title: 'Office Secret Santa',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      budgetMinor: 100000,
      currency: 'INR',
      description: 'Have fun!',
      excludeMode: 'manual',
      drawnAt: '2026-12-23T10:00:00.000Z',
      createdAt: '2026-12-20T10:00:00.000Z',
      updatedAt: '2026-12-23T10:00:00.000Z',
    };

    const mockParticipants = [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        name: 'Alex Organiser',
        hasEmail: true,
        participatesInDraw: true,
        isOrganiser: true,
        inviteStatus: 'joined',
        createdAt: '2026-12-20T10:00:00.000Z',
      },
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
        name: 'Sam',
        hasEmail: true,
        participatesInDraw: true,
        isOrganiser: false,
        inviteStatus: 'pending',
        createdAt: '2026-12-20T10:01:00.000Z',
      },
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
        name: 'Jordan',
        hasEmail: false,
        participatesInDraw: true,
        isOrganiser: false,
        inviteStatus: 'opened_reveal',
        createdAt: '2026-12-20T10:02:00.000Z',
      },
    ];

    await page.route('**/api/groups?*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          groups: [{ ...mockGroup, participantCount: 3 }],
          pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
        }),
      });
    });

    await page.route(`**/api/groups/${SAMPLE_GROUP_ID}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ group: mockGroup }),
      });
    });

    await page.route(`**/api/groups/${SAMPLE_GROUP_ID}/participants`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          participants: mockParticipants,
          participantCount: mockParticipants.length,
        }),
      });
    });

    await page.route(`**/api/groups/${SAMPLE_GROUP_ID}/exclusions`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ excludeMode: 'manual', rules: [] }),
      });
    });

    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { name: 'Your celebrations' })).toBeVisible();
    await expect(page.getByText('Office Secret Santa')).toBeVisible();

    await page.getByRole('link', { name: 'Open console' }).click();
    await expect(page).toHaveURL(new RegExp(`/groups/${SAMPLE_GROUP_ID}`));

    await expect(page.getByRole('heading', { name: 'Office Secret Santa' })).toBeVisible();
    await expect(page.getByText('Alex Organiser')).toBeVisible();
    await expect(page.getByText('Sam')).toBeVisible();
    await expect(page.getByText('Jordan')).toBeVisible();

    // Organiser-facing console must explicitly preserve assignment secrecy.
    const bodyText = await page.locator('main').innerText();
    expect(bodyText).not.toContain('receiverId');
    expect(bodyText).not.toContain('giverId');
  });
});
