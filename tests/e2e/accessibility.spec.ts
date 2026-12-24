import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const SAMPLE_INVITE_TOKEN = 'a11y_test_invite_token_abcdefghijklmnopqrstuvwxyz0123';
const SAMPLE_GROUP_ID = '11111111-1111-4111-8111-111111111111';
const SESSION_COOKIE_VALUE = process.env.PLAYWRIGHT_TEST_SESSION_COOKIE ?? '';

async function expectNoWcagViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

async function mockAcceptedWishlistOnlyInvite(page: Page) {
  await page.route('**/api/invitation/resolve', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        group: {
          id: SAMPLE_GROUP_ID,
          title: 'Studio Gift Exchange',
          occasion: 'Holiday',
          type: 'wishlist_only',
          status: 'open',
          eventDate: '2026-12-25',
          budgetMinor: 150000,
          currency: 'INR',
          message: 'Share ideas below.',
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
        peers: [
          { id: '44444444-4444-4444-8444-444444444444', name: 'Diya' },
          { id: '55555555-5555-4555-8555-555555555555', name: 'Kabir' },
        ],
      }),
    });
  });

  await page.route('**/api/invitation/wishlist/recipient', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        wishlist: {
          participantId: '44444444-4444-4444-8444-444444444444',
          participantName: 'Diya',
          title: 'Diya Picks',
          updatedAt: '2026-12-24T10:00:00.000Z',
          items: [
            {
              id: '66666666-6666-4666-8666-666666666666',
              title: 'Pour-over kettle',
              url: 'https://example.com/kettle',
              priceMinor: 250000,
              notes: 'Matte black',
              sortOrder: 0,
              createdAt: '2026-12-24T10:00:00.000Z',
              isReserved: false,
              reservedByMe: false,
            },
          ],
        },
      }),
    });
  });
}

test.describe('Phase 5E.2 — WCAG 2.2 AA accessibility & keyboard navigation', () => {
  test('1. Home page passes axe WCAG 2.2 AA and skip link moves focus to main content', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Secret Santa Planner' })).toBeVisible();
    await expectNoWcagViolations(page);

    await page.keyboard.press('Tab');
    const skipLink = page.getByRole('link', { name: 'Skip to main content' });
    await expect(skipLink).toBeFocused();
    await page.keyboard.press('Enter');

    const activeId = await page.evaluate(() => document.activeElement?.id ?? '');
    expect(activeId).toBe('main-content');
  });

  test('2. Sign-in page passes axe WCAG 2.2 AA and exposes skip link first', async ({ page }) => {
    await page.goto('/sign-in');
    await expect(page.getByRole('heading', { name: 'Sign in to your dashboard' })).toBeVisible();
    await expectNoWcagViolations(page);

    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
  });

  test('3. Creation wizard (/create) passes axe WCAG 2.2 AA including contrast tokens', async ({
    page,
  }) => {
    await page.goto('/create');
    await expect(page.getByRole('progressbar', { name: 'Setup progress' })).toBeVisible();
    await expectNoWcagViolations(page);

    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
  });

  test('4. Invitation & wishlist UI (/i#<token>) passes axe WCAG 2.2 AA, focus rings, and peer ARIA', async ({
    page,
  }) => {
    await mockAcceptedWishlistOnlyInvite(page);
    await page.goto(`/i#${SAMPLE_INVITE_TOKEN}`);

    await expect(page.getByTestId('own-wishlist-section')).toBeVisible();
    await expect(page.getByTestId('wishlist-only-browser')).toBeVisible();
    await expectNoWcagViolations(page);

    // Verify wishlist title input uses .app-input and shows visible focus outline.
    const titleInput = page.locator('#own-wishlist-title');
    await expect(titleInput).toHaveClass(/app-input/);
    await titleInput.focus();
    const outlineWidth = await titleInput.evaluate(
      (el) => window.getComputedStyle(el).outlineWidth,
    );
    expect(Number.parseFloat(outlineWidth)).toBeGreaterThanOrEqual(2);

    // Verify peer group ARIA and aria-pressed toggle state.
    const peerGroup = page.getByRole('group', { name: 'Participants' });
    await expect(peerGroup).toBeVisible();
    const diyaBtn = peerGroup.getByRole('button', { name: 'Diya' });
    await expect(diyaBtn).toHaveAttribute('aria-pressed', 'false');
    await diyaBtn.click();
    await expect(diyaBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('recipient-wishlist')).toBeVisible();
  });

  test('5. Group console inline confirmation cancels on Escape and restores trigger focus (requires DB session)', async ({
    page,
  }) => {
    test.skip(
      !SESSION_COOKIE_VALUE,
      'Requires PLAYWRIGHT_TEST_SESSION_COOKIE backed by a migrated PostgreSQL test database.',
    );

    const baseUrl = new URL(process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3000');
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

    await page.goto(`/groups/${SAMPLE_GROUP_ID}`);
    const archiveTrigger = page.getByRole('button', { name: 'Archive' });
    await archiveTrigger.click();
    const confirmRegion = page.getByRole('group', { name: /Confirm archiving/i });
    await expect(confirmRegion).toBeVisible();
    await confirmRegion.getByRole('button', { name: 'Cancel' }).focus();
    await page.keyboard.press('Escape');
    await expect(confirmRegion).toBeHidden();
    await expect(archiveTrigger).toBeFocused();
  });
});
