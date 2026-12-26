import { PASSWORD, connection, emailForm, expect, mailedLink, newEmail, signIn, test } from './helpers';

const session = (page: import('@playwright/test').Page) => page.getByRole('navigation', { name: 'Site navigation and account' }).getByRole('link', { name: /^(Sign in|Account)$/ });
const button = (page: import('@playwright/test').Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });

test.describe('accounts', () => {
  // A refused sign-in is an error to the browser's console, and a normal answer to us.
  test.use({ allow: [[/Failed to load resource: the server responded with a status of 40[0-3]/], { scope: 'test' }] });

  test('the sign-in page offers Google, Apple and email, with the email form behind a button', async ({ page }) => {
    await page.goto('/signin');
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue with Apple' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue with email' })).toBeVisible();
    await expect(page.getByText('Facebook')).toHaveCount(0);
    await expect(page.getByText(/Continue with phone/i)).toHaveCount(0);
    await expect(page.getByLabel('Email')).toHaveCount(0); // hidden until you choose email
    await page.getByRole('button', { name: 'Continue with email' }).click();
    await expect(page.getByLabel('Email')).toBeVisible();
    // A provider with no keys points the person to email instead.
    await page.getByRole('button', { name: 'Continue with Apple' }).click();
    await expect(page.getByRole('status')).toContainText('Apple sign-in isn’t set up yet');
    await expect(page).toHaveURL(/\/signin$/);
  });

  test('sign up, confirm, sign in, sign out', async ({ page }) => {
    const email = newEmail();
    await page.goto('/video-downloader');
    await session(page).click();
    await expect(page).toHaveURL('/signin?next=%2Fvideo-downloader');
    await page.getByRole('link', { name: 'Create an account' }).click();
    await emailForm(page);
    await page.getByLabel('Your name').fill('Ana');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel(/^Password/).fill('password123');
    await button(page, 'Create account').click();
    await expect(page.getByRole('alert')).toContainText('easy to guess');
    await page.getByLabel(/^Password/).fill(PASSWORD);
    await button(page, 'Create account').click();
    await expect(page.getByRole('status')).toContainText(email);

    await page.goto('/signin?next=/video-downloader');
    await emailForm(page);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel(/^Password/).fill(PASSWORD);
    await button(page, 'Sign in').click();
    await expect(page.getByRole('alert')).toContainText('Confirm your email address first');

    await page.goto(await mailedLink(page, email, /Confirm/));
    await expect(page).toHaveURL('/confirm-email'); // the secret part is gone from the address
    await button(page, 'Confirm my email').click();
    await expect(page.getByRole('status')).toContainText('confirmed');
    await page.goto('/signin?next=/video-downloader');
    await emailForm(page);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel(/^Password/).fill('not the password');
    await button(page, 'Sign in').click();
    await expect(page.getByRole('alert')).toHaveText('That email and password don’t match.');
    await page.getByLabel(/^Password/).fill(PASSWORD);
    await button(page, 'Sign in').click();
    await expect(page).toHaveURL('/video-downloader');
    await session(page).click();
    await expect(page.getByText('You have 1 free try')).toBeVisible();
    await expect(page.getByText(email)).toBeVisible();
    await button(page, 'Sign out').click();
    await expect(session(page)).toHaveText('Sign in');
    await page.goto('/account');
    await expect(page).toHaveURL('/signin?next=%2Faccount');
  });

  test('a forgotten password is replaced by email', async ({ page, browser }) => {
    const email = await signIn(page, { plan: false });
    const elsewhere = await (await browser.newContext({ extraHTTPHeaders: connection() })).newPage();
    await elsewhere.goto(new URL('/forgot-password', page.url()).href);
    await elsewhere.getByLabel('Email').fill(email);
    await button(elsewhere, 'Email me a link').click();
    await expect(elsewhere.getByRole('status')).toContainText('30 minutes');
    await elsewhere.goto(await mailedLink(elsewhere, email, /Choose a new password/));
    await elsewhere.getByLabel(/^New password/).fill('a much better secret');
    await button(elsewhere, 'Save new password').click();
    await elsewhere.getByRole('status').waitFor();
    await elsewhere.locator('.acc-card').getByRole('link', { name: 'Sign in' }).click();
    await emailForm(elsewhere);
    await elsewhere.getByLabel('Email').fill(email);
    await elsewhere.getByLabel(/^Password/).fill('a much better secret');
    await button(elsewhere, 'Sign in').click();
    await expect(session(elsewhere)).toHaveText('Account');
    await page.goto('/account'); // the first browser was signed out
    await expect(page).toHaveURL('/signin?next=%2Faccount');
    await elsewhere.context().close();
  });

  test('links that are broken or lead elsewhere are harmless', async ({ page }) => {
    await page.goto('/reset-password');
    await expect(page.getByText('This link is incomplete')).toBeVisible();
    await page.goto('/confirm-email#token=made-up');
    await button(page, 'Confirm my email').click();
    await expect(page.getByRole('alert')).toContainText('expired or was already used');
    const email = await signIn(page, { plan: false });
    await page.request.post('/api/auth/sign-out', { data: {}, headers: { origin: new URL(page.url()).origin } });
    await page.goto('/signin?next=https://evil.example/');
    await emailForm(page);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel(/^Password/).fill(PASSWORD);
    await button(page, 'Sign in').click();
    await expect(page).toHaveURL('/');
  });

  test('a password can be changed and the account deleted', async ({ page }) => {
    await signIn(page, { plan: false });
    await page.goto('/account');
    await page.getByLabel('Current password').fill(PASSWORD);
    await page.getByLabel(/^New password/).fill('a much better secret');
    await button(page, 'Change password').click();
    await expect(page.getByRole('status').first()).toContainText('Your password is changed');
    await button(page, 'Delete account').click();
    await page.getByLabel('Your password').fill(PASSWORD);
    await button(page, 'Delete my account').click();
    await expect(page.getByRole('alert')).toHaveText('That password isn’t right.');
    await page.getByLabel('Your password').fill('a much better secret');
    await button(page, 'Delete my account').click();
    await expect(page).toHaveURL('/');
    await expect(session(page)).toHaveText('Sign in');
  });
});

test.describe('the monthly plan', () => {
  test.use({ allow: [[/^other host: http:\/\/localhost:\d+\/(pay|manage)\//], { scope: 'test' }] });

  test('is bought and cancelled on the payment service’s own pages', async ({ page }) => {
    await signIn(page, { plan: false });
    await page.goto('/account');
    await button(page, 'Get the monthly plan').click();
    await expect(page.getByRole('heading', { name: 'Pretend payment page' })).toBeVisible();
    await page.goBack(); // changing your mind costs nothing
    await expect(page.getByText('You have 1 free try')).toBeVisible();
    await button(page, 'Get the monthly plan').click();
    await button(page, 'Pay $6.00').click();
    await expect(page.getByText('Thank you. Your monthly plan is on.')).toBeVisible();
    await expect(page).toHaveURL('/account');
    await expect(page.getByText(/^Renews on /)).toBeVisible();
    await button(page, 'Change card or cancel').click();
    await button(page, 'Cancel plan').click();
    await expect(page.getByText(/You can use everything until /)).toBeVisible();
  });
});

for (const path of ['/signin', '/signup', '/forgot-password', '/account']) {
  test(`${path} fits the screen`, async ({ page }) => {
    if (path === '/account') await signIn(page);
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  });
}

test('pricing leads to an account, and then to the plan', async ({ page }) => {
  await page.goto('/pricing');
  const plan = page.getByRole('region', { name: 'Monthly plan' });
  await expect(plan).toContainText('$6 a month');
  await plan.getByRole('link', { name: 'Get the monthly plan' }).click();
  await expect(page).toHaveURL(/\/signup\?next=%2Faccount$/);
  await signIn(page, { plan: false });
  await page.goto('/pricing');
  await expect(session(page)).toHaveText('Account');
  await expect(page.getByRole('link', { name: 'Sign up' })).toHaveCount(0);
  await plan.getByRole('link', { name: 'Get the monthly plan' }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole('button', { name: 'Get the monthly plan' })).toBeVisible();
});
