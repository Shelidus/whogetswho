import { expect, test, type Page } from '@playwright/test';

const SAMPLE_GROUP_ID = '11111111-1111-4111-8111-111111111111';
const SAMPLE_INVITE_TOKEN = 'qa_test_invite_token_abcdefghijklmnopqrstuvwxyz0123';
const SESSION_COOKIE_VALUE = process.env.PLAYWRIGHT_TEST_SESSION_COOKIE ?? '';

function attachErrorCollectors(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // Next.js route announcer & dev overlay apply inline style attributes under strict nonce CSP.
      if (!text.includes("Content Security Policy directive 'style-src")) {
        consoleErrors.push(text);
      }
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  return { consoleErrors, pageErrors };
}

async function assertNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
}

test.describe('Phase 5E.3 — Responsive, Wizard, Invitation, Wishlist, Reservation & Error QA', () => {
  test('1. Responsive layouts have zero horizontal overflow and zero console/page errors across desktop, tablet, and mobile', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = attachErrorCollectors(page);

    await page.route('**/api/invitation/resolve', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          group: {
            id: SAMPLE_GROUP_ID,
            title: 'Long Celebration Name For Responsive Layout Verification',
            occasion: 'Holiday',
            type: 'wishlist_only',
            status: 'open',
            eventDate: '2026-12-25',
            budgetMinor: 250000,
            currency: 'INR',
            message: 'Welcome everyone! Share your favourite gift ideas below.',
          },
          participant: {
            id: '22222222-2222-4222-8222-222222222222',
            name: 'Aarav',
            inviteStatus: 'joined',
          },
          canAccept: false,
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

    await page.route('**/api/invitation/wishlist/peers', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          peers: [{ id: '44444444-4444-4444-8444-444444444444', name: 'Diya' }],
        }),
      });
    });

    const viewports = [
      { name: 'desktop', width: 1280, height: 800 },
      { name: 'tablet', width: 768, height: 1024 },
      { name: 'mobile', width: 390, height: 844 },
    ];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      for (const path of ['/', '/sign-in', '/create', `/i#${SAMPLE_INVITE_TOKEN}`]) {
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        await assertNoHorizontalOverflow(page);
      }
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('2. Nine-step creation wizard completes end-to-end with validation recovery, back/next, reload persistence, and OTP completion', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = attachErrorCollectors(page);
    let completionCalls = 0;

    await page.route('**/api/auth/otp/request', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'sent', cooldownSeconds: 60, expiresInSeconds: 600 }),
      });
    });

    await page.route('**/api/auth/otp/verify', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: '10000000-0000-4000-8000-000000000001',
            email: 'organiser@example.com',
            displayName: 'Aarav',
            createdAt: '2026-12-24T10:00:00.000Z',
          },
        }),
      });
    });

    await page.route('**/api/groups/complete', async (route) => {
      completionCalls += 1;
      const reqBody = route.request().postDataJSON() as {
        participants: Array<{
          clientId: string;
          name: string;
          participatesInDraw: boolean;
          isOrganiser: boolean;
        }>;
      };
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          group: {
            id: SAMPLE_GROUP_ID,
            title: 'Winter Studio Exchange',
            occasion: 'Secret Santa',
            type: 'draw',
            status: 'open',
            eventDate: '2026-12-25',
            budgetMinor: 100000,
            currency: 'INR',
            description: 'Bring something thoughtful!',
            excludeMode: 'none',
          },
          participantCount: reqBody.participants.length,
          participants: reqBody.participants.map((p, idx) => ({
            id: `10000000-0000-4000-8000-00000000001${idx + 1}`,
            clientId: p.clientId,
            name: p.name,
            isOrganiser: p.isOrganiser,
            participatesInDraw: p.participatesInDraw,
            inviteStatus: 'pending',
            createdAt: '2026-12-24T10:00:00.000Z',
            inviteUrl: `http://localhost:3000/i#tok${idx + 1}`,
          })),
        }),
      });
    });

    await page.goto('/create');

    // Step 1: validation error when empty, then recover.
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.locator('#organiser-name-error')).toBeVisible();
    await page.getByPlaceholder('Enter your name').fill('Aarav');
    await page.getByRole('button', { name: 'Continue' }).click();

    // Step 2: Participants
    await page.getByPlaceholder('Add name 2').fill('Diya');
    await page.getByPlaceholder('Add name 3').fill('Kabir');
    const step2Continue = page.getByRole('button', { name: 'Continue' });
    await step2Continue.scrollIntoViewIfNeeded();
    await step2Continue.click();

    // Step 3: Exclusions -> Back & Continue check + reload persistence
    await expect(page.getByRole('progressbar', { name: 'Setup progress' })).toHaveAttribute(
      'aria-valuenow',
      '3',
    );
    await page.reload();
    await expect(page.getByRole('progressbar', { name: 'Setup progress' })).toHaveAttribute(
      'aria-valuenow',
      '3',
    );
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page.getByRole('progressbar', { name: 'Setup progress' })).toHaveAttribute(
      'aria-valuenow',
      '2',
    );
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();

    // Step 4: Event & occasion
    await page.locator('.event-option').first().click();
    await page.getByPlaceholder('Enter a celebration name').fill('Winter Studio Exchange');
    await page.getByRole('button', { name: 'Continue' }).click();

    // Step 5: Event date
    await page.locator('.date-option').first().click();
    await page.getByRole('button', { name: 'Continue' }).click();

    // Step 6: Budget
    await page.locator('.budget-option').first().click();
    await page.getByRole('button', { name: 'Continue' }).click();

    // Step 7: Invitation message
    await page.getByPlaceholder('Write a message...').fill('Bring something thoughtful!');
    await page.getByRole('button', { name: 'Continue' }).click();

    // Step 8: Organiser email (invalid then valid)
    await page.getByPlaceholder('Enter your email').fill('invalid-email');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.locator('#organiser-email-error')).toBeVisible();
    await page.getByPlaceholder('Enter your email').fill('organiser@example.com');
    await page.getByRole('button', { name: 'Continue' }).click();

    // Step 9: OTP request, verify, and group creation
    await page.getByRole('button', { name: 'Email me a 6-digit code' }).click();
    await page.getByLabel('Enter the code from the email').fill('123456');
    await page.getByRole('button', { name: 'Verify email' }).click();
    await expect(page.getByText('Email verified')).toBeVisible();

    await page.getByRole('button', { name: 'Create celebration' }).click();
    await expect(page.getByRole('heading', { name: 'One-time invitation links' })).toBeVisible();
    await expect(page.getByText('http://localhost:3000/i#tok1')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Back' })).toHaveCount(0);
    const openConsoleLink = page.getByRole('link', { name: 'Open group console' });
    await expect(openConsoleLink).toBeVisible();
    await expect(openConsoleLink).toHaveAttribute('href', `/groups/${SAMPLE_GROUP_ID}`);
    const dashboardLink = page.getByRole('link', { name: 'Go to dashboard' });
    await expect(dashboardLink).toBeVisible();
    await expect(dashboardLink).toHaveAttribute('href', '/dashboard');
    expect(completionCalls).toBe(1);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('3. Invitation acceptance, reveal, wishlist CRUD, gift reservation & cancellation, and privacy checks', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = attachErrorCollectors(page);
    let inviteStatus: 'pending' | 'joined' | 'opened_reveal' = 'pending';
    let ownTitle = 'My wish list';
    let ownItems: Array<{
      id: string;
      title: string;
      url: string | null;
      priceMinor: number | null;
      notes: string | null;
      sortOrder: number;
      createdAt: string;
    }> = [];
    let reserved = false;

    await page.route('**/api/invitation/resolve', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          group: {
            id: SAMPLE_GROUP_ID,
            title: 'Draw QA Group',
            occasion: 'Secret Santa',
            type: 'draw',
            status: 'drawn',
            eventDate: '2026-12-25',
            budgetMinor: 150000,
            currency: 'INR',
            message: 'Happy holidays!',
          },
          participant: {
            id: '22222222-2222-4222-8222-222222222222',
            name: 'Aarav',
            inviteStatus,
          },
          canAccept: inviteStatus === 'pending',
        }),
      });
    });

    await page.route('**/api/invitation/accept', async (route) => {
      inviteStatus = 'joined';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          accepted: true,
          alreadyAccepted: false,
          group: {
            id: SAMPLE_GROUP_ID,
            title: 'Draw QA Group',
            occasion: 'Secret Santa',
            type: 'draw',
            status: 'drawn',
            eventDate: '2026-12-25',
            budgetMinor: 150000,
            currency: 'INR',
            message: 'Happy holidays!',
          },
          participant: {
            id: '22222222-2222-4222-8222-222222222222',
            name: 'Aarav',
            inviteStatus: 'joined',
          },
        }),
      });
    });

    await page.route('**/api/invitation/reveal', async (route) => {
      inviteStatus = 'opened_reveal';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          revealedAt: '2026-12-24T12:00:00.000Z',
          recipient: {
            id: '44444444-4444-4444-8444-444444444444',
            name: 'Diya',
            wishlist: {
              participantId: '44444444-4444-4444-8444-444444444444',
              participantName: 'Diya',
              title: 'Diya Picks',
              updatedAt: '2026-12-24T10:00:00.000Z',
              items: [
                {
                  id: '66666666-6666-4666-8666-666666666666',
                  title: 'Ceramic Teapot',
                  url: 'https://example.com/teapot',
                  priceMinor: 120000,
                  notes: 'Sage green',
                  sortOrder: 0,
                  createdAt: '2026-12-24T10:00:00.000Z',
                  isReserved: reserved,
                  reservedByMe: reserved,
                },
              ],
            },
          },
          reelNames: ['Meera', 'Diya', 'Kabir'],
        }),
      });
    });

    await page.route('**/api/invitation/reservations/create', async (route) => {
      reserved = true;
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          itemId: '66666666-6666-4666-8666-666666666666',
          isReserved: true,
          reservedByMe: true,
        }),
      });
    });

    await page.route('**/api/invitation/reservations/delete', async (route) => {
      reserved = false;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          itemId: '66666666-6666-4666-8666-666666666666',
          isReserved: false,
          reservedByMe: false,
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
            title: ownTitle,
            updatedAt: '2026-12-24T10:00:00.000Z',
            items: ownItems,
          },
        }),
      });
    });

    await page.route('**/api/invitation/wishlist/update', async (route) => {
      const body = route.request().postDataJSON() as { title: string };
      ownTitle = body.title;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          wishlist: {
            id: '33333333-3333-4333-8333-333333333333',
            title: ownTitle,
            updatedAt: '2026-12-24T10:01:00.000Z',
            items: ownItems,
          },
        }),
      });
    });

    await page.route('**/api/invitation/wishlist/items/add', async (route) => {
      const body = route.request().postDataJSON() as { title: string };
      const item = {
        id: '77777777-7777-4777-8777-777777777777',
        title: body.title,
        url: null,
        priceMinor: null,
        notes: null,
        sortOrder: 0,
        createdAt: '2026-12-24T10:02:00.000Z',
      };
      ownItems = [item];
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          wishlist: {
            id: '33333333-3333-4333-8333-333333333333',
            title: ownTitle,
            updatedAt: '2026-12-24T10:02:00.000Z',
            items: ownItems,
          },
          item,
        }),
      });
    });

    await page.route('**/api/invitation/wishlist/items/delete', async (route) => {
      ownItems = [];
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          wishlist: {
            id: '33333333-3333-4333-8333-333333333333',
            title: ownTitle,
            updatedAt: '2026-12-24T10:03:00.000Z',
            items: ownItems,
          },
        }),
      });
    });

    await page.goto(`/i#${SAMPLE_INVITE_TOKEN}`);
    await page.getByRole('button', { name: 'Accept invitation' }).click();
    await expect(page.getByRole('heading', { name: "You're in!" })).toBeVisible();

    // Draw a Name vertical spinning meter -> celebratory reveal
    await page.getByRole('button', { name: 'Draw a Name' }).click();
    await expect(page.getByTestId('draw-name-spinner')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Diya', exact: true })).toBeVisible({
      timeout: 6000,
    });
    await expect(page.getByText('Match revealed')).toBeVisible();
    await expect(page.getByTestId('recipient-wishlist')).toContainText('Ceramic Teapot');

    // Reserve & cancel gift
    await page.getByRole('button', { name: 'Reserve gift' }).click();
    await expect(page.getByText('Reserved by you')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel reservation' }).click();
    await expect(page.getByRole('button', { name: 'Reserve gift' })).toBeVisible();

    // Own wishlist edit & item add/remove; ensure no reservation controls appear on own wishlist
    const ownSection = page.getByTestId('own-wishlist-section');
    await ownSection.locator('#own-wishlist-title').fill('Aarav Cozy List');
    await ownSection.getByRole('button', { name: 'Save title' }).click();
    await expect(ownSection.getByRole('heading', { name: 'Aarav Cozy List' })).toBeVisible();

    await ownSection.getByLabel('New item title').fill('Wool Scarf');
    await ownSection.getByRole('button', { name: 'Add item' }).click();
    await expect(ownSection).toContainText('Wool Scarf');
    await expect(ownSection.getByRole('button', { name: 'Reserve gift' })).toHaveCount(0);

    await ownSection.getByRole('button', { name: 'Remove' }).click();
    await expect(ownSection).not.toContainText('Wool Scarf');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('4. Network failure & conflict recovery on /i and rate-limit error on /sign-in', async ({
    page,
  }) => {
    let failFirstResolve = true;
    await page.route('**/api/invitation/resolve', async (route) => {
      if (failFirstResolve) {
        failFirstResolve = false;
        await route.abort();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          group: {
            id: SAMPLE_GROUP_ID,
            title: 'Recovery Group',
            occasion: 'Holiday',
            type: 'wishlist_only',
            status: 'open',
            eventDate: null,
            budgetMinor: null,
            currency: 'INR',
            message: null,
          },
          participant: {
            id: '22222222-2222-4222-8222-222222222222',
            name: 'Aarav',
            inviteStatus: 'joined',
          },
          canAccept: false,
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

    await page.route('**/api/invitation/wishlist/peers', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ peers: [] }),
      });
    });

    await page.goto(`/i#${SAMPLE_INVITE_TOKEN}`);
    await expect(
      page.getByRole('heading', { name: "We couldn't check this invitation" }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByTestId('own-wishlist-section')).toBeVisible();

    // Sign-in rate limit error displays safely
    await page.route('**/api/auth/otp/request', async (route) => {
      await route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many code requests. Please wait a moment and try again.',
          },
        }),
      });
    });

    await page.goto('/sign-in');
    await page.getByLabel('Email address').fill('organiser@example.com');
    await page.getByRole('button', { name: 'Email me a 6-digit code' }).click();
    await expect(page.locator('.app-alert-error')).toContainText('Too many code requests');
  });

  test('5. Authenticated dashboard & group console QA (requires DB session)', async ({ page }) => {
    test.skip(
      !SESSION_COOKIE_VALUE,
      'Requires PLAYWRIGHT_TEST_SESSION_COOKIE backed by a migrated PostgreSQL test database.',
    );

    const baseUrl = new URL(process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3000');
    await page.context().addCookies([
      {
        name: 'ss_session',
        value: SESSION_COOKIE_VALUE,
        domain: baseUrl.hostname,
        path: '/',
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);

    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { name: /celebrations/i })).toBeVisible();
  });
});
