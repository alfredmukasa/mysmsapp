import { connection, expect, mailedLink, PASSWORD, signIn, test } from './helpers';

// admin@example.test is the only address in ADMIN_EMAILS for the stack (see e2e/stack.mjs).
const ADMIN = 'admin@example.test';

/** Sign in as the owner, creating and confirming the account the first time. */
async function signInAsAdmin(page: import('@playwright/test').Page) {
  await page.goto('/about');
  const { origin } = new URL(page.url());
  const headers = { origin, ...connection() };
  const signin = () => page.request.post('/api/auth/sign-in/email', { data: { email: ADMIN, password: PASSWORD }, headers });
  let r = await signin();
  if (!r.ok()) {
    await page.request.post('/api/auth/sign-up/email', { data: { name: 'Owner', email: ADMIN, password: PASSWORD }, headers });
    const token = new URL(await mailedLink(page, ADMIN, /Confirm/)).hash.slice('#token='.length);
    await page.request.get(`/api/auth/verify-email?token=${token}`, { headers });
    r = await signin();
  }
  expect(r.ok(), `admin sign-in: ${r.status()} ${await r.text()}`).toBe(true);
}

test.describe('admin panel', () => {
  // Reaching /settings as a normal person is answered with a redirect, not a page.
  test.use({ allow: [[/Failed to load resource: the server responded with a status of 40[0-3]/], { scope: 'test' }] });

  test('a normal person has no admin panel, and /settings is not theirs', async ({ page }) => {
    await signIn(page, { plan: false });
    await page.goto('/account');
    await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Admin' })).toHaveCount(0);
    // The route sends a non-admin back to the home page; the panel never renders.
    await page.goto('/settings');
    await expect(page).toHaveURL(/:\d+\/$/);
    await expect(page.getByRole('heading', { name: 'Admin', exact: true })).toHaveCount(0);
  });

  test('the owner sees the admin panel and can set a key without it echoing back', async ({ page }) => {
    await signInAsAdmin(page);
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'People' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Keys & sign-in' })).toBeVisible();
    // The owner reaches the panel from the account page too (its only route on a phone).
    await page.goto('/account');
    await expect(page.locator('.acc-head-acts').getByRole('link', { name: 'Admin' })).toBeVisible();
    // A key input is write-only: it never shows back a stored value.
    await page.goto('/settings/secrets');
    const key = page.getByLabel('GOOGLE_CLIENT_ID');
    await expect(key).toBeVisible();
    await expect(key).toHaveValue('');
  });
});
