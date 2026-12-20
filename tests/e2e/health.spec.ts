import { expect, test } from '@playwright/test';

test('home page and health endpoint respond', async ({ page, request }) => {
  const health = await request.get('/api/health');
  expect(health.status()).toBe(200);
  const body = await health.json();
  expect(body.status).toBe('ok');

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Secret Santa Planner' })).toBeVisible();
});
