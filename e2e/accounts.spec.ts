import fs from 'node:fs';
import { PASSWORD, connection, emailForm, expect, mailedLink, newEmail, openMenu, signIn, test } from './helpers';
import { asPhoto, photo } from './made';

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
    await expect(page.getByText('Free subscription')).toBeVisible();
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

  test('a refused upload says why, however large it is', async ({ page, problems }) => {
    await page.goto('/about');
    const answers = await page.evaluate(async () => {
      const send = async (mb: number) => {
        const body = new FormData();
        body.append('file', new Blob([new Uint8Array(mb * 1024 * 1024)]), 'a.docx');
        const r = await fetch('/api/convert-to-image', { method: 'POST', body });
        return `${r.status} ${(await r.json()).code}`;
      };
      const out: string[] = [];
      for (const mb of [1, 3, 3, 3, 20, 20, 60]) out.push(await send(mb));
      return out;
    });
    expect(new Set(answers)).toEqual(new Set(['401 signin']));
    problems.length = 0; // the browser notes each 401 in its console
  });

  test('a password can be changed and the account deleted', async ({ page }) => {
    await signIn(page, { plan: false });
    await page.goto('/account');
    await button(page, 'Edit password').click();
    await page.getByLabel('Current password').fill(PASSWORD);
    await page.getByLabel(/^New password/).fill('a much better secret');
    await button(page, 'Save password').click();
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

test('the account rests at the bottom of the menu, under a line', async ({ page }) => {
  await signIn(page, { plan: false });
  const foot = () => page.evaluate(() => {
    const open = document.querySelector('.ws-drawer[open]');
    const menu = open ?? document.querySelector('.ws-shell-header')!;
    const all = menu.querySelector(':scope > .ws-rail-foot, :scope > div > .ws-rail-foot');
    const mine = all?.querySelector('a[href="/account"]')?.getBoundingClientRect();
    if (!all || !mine?.height) return 'not there yet';
    return { line: getComputedStyle(all).borderTopWidth, gap: Math.round(innerHeight - mine.bottom) <= 32, inside: mine.bottom <= innerHeight };
  });
  const right = { line: '1px', gap: true, inside: true };
  // A computer, a phone, and a phone on its side, where the tools need more room than there is.
  for (const size of [{ width: 1280, height: 720 }, { width: 390, height: 780 }, { width: 780, height: 360 }]) {
    await page.setViewportSize(size);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Convert Any File' })).toBeVisible();
    await openMenu(page);
    await expect.poll(foot, { message: `${size.width} by ${size.height}` }).toEqual(right);
  }
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name: 'Account' }).click();
  await expect(page).toHaveURL('/account');
});

test.describe('signing out while the page is still loading', () => {
  test.use({ allow: [[/401 \(Unauthorized\).*\/api\/account\/devices/], { scope: 'test' }] });

  test('ends quietly, and nobody is asked to sign in', async ({ page }) => {
    await signIn(page, { plan: false });
    let answer = () => {};
    const held = new Promise<void>((go) => { answer = go; });
    await page.route('**/api/account/devices', async (route) => { await held; await route.continue(); });
    await page.goto('/account');
    await button(page, 'Sign out').click();
    await expect(session(page)).toHaveText('Sign in');
    const refused = page.waitForResponse('**/api/account/devices');
    answer();
    expect((await refused).status()).toBe(401);
    await page.waitForTimeout(500);
    await expect(page.locator('.acc-prompt')).toHaveCount(0);
    await expect(page.getByText('Sign in to use this tool.')).toHaveCount(0);
  });
});

test.describe('the monthly plan', () => {
  test.use({ allow: [[/^other host: http:\/\/localhost:\d+\/(pay|manage|change)\//], { scope: 'test' }] });

  test('is bought and cancelled on the payment service’s own pages', async ({ page }) => {
    await signIn(page, { plan: false });
    await page.goto('/account');
    await page.getByRole('link', { name: 'Upgrade' }).click();
    await button(page, 'Get the monthly plan').click();
    await expect(page.getByRole('heading', { name: 'Pretend payment page' })).toBeVisible();
    await page.goBack(); // changing your mind costs nothing
    await button(page, 'Get the monthly plan').click();
    await button(page, 'Pay $6.00').click();
    await expect(page.getByText('Thank you. Your plan is on.')).toBeVisible();
    await expect(page).toHaveURL('/account');
    await expect(page.getByText(/^Renews on /)).toBeVisible();
    // Small, and in the settings: the plan itself has no button for it. The help pages lead straight there.
    await expect(page.locator('#plan').getByRole('button')).toHaveCount(0);
    await page.goto('/refunds');
    await page.getByRole('main').getByRole('link', { name: 'account' }).first().click();
    await expect(page.locator('#settings').getByRole('button', { name: 'Change card or cancel' })).toBeInViewport();
    await button(page, 'Change card or cancel').click();
    await button(page, 'Cancel plan').click();
    await expect(page.getByText(/You can use everything until /)).toBeVisible();
    await expect(button(page, 'Keep plan or change card')).toBeVisible(); // the way back, by its name
    await expect(button(page, 'Change card or cancel')).toHaveCount(0);
  });
});

test('a failed payment asks for a card beside the plan, where it is seen', async ({ page }) => {
  await signIn(page);
  await page.route('**/api/account', async (route) => { const now = await (await route.fetch()).json(); await route.fulfill({ json: { ...now, paid: false, plan: { ...now.plan, active: false, status: 'past_due' } } }); });
  await page.goto('/account');
  await expect(page.locator('#plan').getByRole('button', { name: 'Update card' })).toBeVisible();
  await expect(page.locator('#plan')).toContainText('Your last payment did not go through');
  await expect(button(page, 'Change card or cancel')).toHaveCount(0);
});

test.describe('Max', () => {
  test.use({ allow: [[/^other host: http:\/\/localhost:\d+\/(pay|change)\//], { scope: 'test' }] });

  test('replaces the monthly plan on the payment service’s page', async ({ page }) => {
    await signIn(page, { plan: false });
    await page.goto('/pricing');
    await button(page, 'Get the monthly plan').click();
    await button(page, 'Pay $6.00').click();
    await expect(page.getByText('Monthly subscription')).toBeVisible();
    await expect(page.getByText('of 3 GB used')).toBeVisible();
    await page.getByRole('link', { name: 'Upgrade' }).click();
    await button(page, 'Get Max').click();
    await button(page, 'Change to Max').click();
    await expect(page.getByText('Max subscription')).toBeVisible();
    await expect(page.getByText('of 15 GB used')).toBeVisible();
    // Premium is above Max, and is on sale only where files can be shared.
    const { plan } = await (await page.request.get('/api/config')).json();
    await expect(page.getByRole('link', { name: 'Upgrade' })).toHaveCount(plan.tiers.premium ? 1 : 0);
  });

  test('a click right after paying is not undone when the page finishes checking', async ({ page }) => {
    await signIn(page, { plan: false });
    await page.goto('/pricing');
    await button(page, 'Get the monthly plan').click();
    await expect(page.getByRole('heading', { name: 'Pretend payment page' })).toBeVisible();
    // The last check answers after the click, while the next page is still opening.
    const wait = (ms: number) => new Promise((r) => { setTimeout(r, ms); });
    let asked = 0;
    await page.route('**/api/config', async (route) => { asked += 1; if (asked > 1) await wait(1500); await route.continue(); });
    await page.route(/PricingPage/, async (route) => { await wait(3000); await route.continue(); });
    await button(page, 'Pay $6.00').click();
    await expect(page.getByText('Monthly subscription')).toBeVisible();
    await page.getByRole('link', { name: 'Upgrade' }).click();
    await expect(button(page, 'Get Max')).toBeVisible();
    await expect(page).toHaveURL('/pricing');
  });
});

test.describe('storage', () => {
  /** Turn a small picture into a JPG on the Convert page. */
  const convertPicture = async (page: import('@playwright/test').Page, name: string) => {
    await page.goto('/');
    const png = await page.evaluate(() => { const c = Object.assign(document.createElement('canvas'), { width: 40, height: 30 }); c.getContext('2d')!.fillRect(0, 0, 40, 30); return c.toDataURL('image/png').split(',')[1]; });
    await page.locator('input[type=file]').first().setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await page.locator('.ws-pick select').selectOption('jpg');
    await page.locator('.ws-go').first().click();
    await expect(page.locator('.ws-file .ws-mark')).toHaveAttribute('data-status', 'done');
  };

  test('finished files go to Cloud once it is chosen, can be fetched again, and deleted', async ({ page }) => {
    await signIn(page, { plan: false });
    const uploads: string[] = [];
    page.on('request', (r) => { if (r.url().includes('/api/uploads')) uploads.push(r.url()); });
    await convertPicture(page, 'first.png');
    await page.waitForTimeout(1000);
    expect(uploads).toEqual([]); // on this device, as before

    await page.goto('/account');
    await expect(page.getByText('No files stored right now')).toBeVisible();
    await page.getByRole('radio', { name: 'Cloud' }).check();
    await expect(page.getByRole('radio', { name: 'Cloud' })).toBeChecked();
    await convertPicture(page, 'second.png');
    await expect(page.getByText('Saved to Cloud')).toBeVisible();

    await page.goto('/account');
    await expect(page.locator('.ac-used strong')).toHaveText('1 KB');
    await button(page, /^Converted/).click();
    const saved = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download second.jpg' }).click();
    const file = await saved;
    expect(file.suggestedFilename()).toBe('second.jpg');
    expect([...fs.readFileSync(await file.path()).subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    await button(page, 'Delete files').click();
    await button(page, 'Delete my files').click();
    await expect(page.getByText('No files stored right now')).toBeVisible();
  });

  test('the folders on the account page are those of the tools, and change with what is in them', async ({ page }) => {
    await signIn(page, { plan: false });
    await page.goto('/account');
    const rows = page.locator('#storage .ac-folder > button');
    await expect(page.getByText('No files stored right now.')).toBeVisible();
    await expect(page.getByText('New files stay on your device.')).toBeVisible();
    await expect(page.locator('.ac-used')).toContainText('of 50 MB used');
    // One file of each tool, stored the way the tools do it.
    const headers = { origin: new URL(page.url()).origin };
    const put = async (name: string, by: string, bytes: number) => {
      const { id } = await (await page.request.post('/api/uploads', { data: { purpose: 'keep', name, size: bytes, by }, headers })).json();
      expect((await page.request.put(`/api/uploads/${id}/parts/1`, { data: Buffer.alloc(bytes, 1), headers })).ok()).toBe(true);
      expect((await page.request.post(`/api/uploads/${id}/complete`, { data: {}, headers })).ok()).toBe(true);
    };
    await put('letter.pdf', 'convert', 300_000); await put('small.jpg', 'compress', 200_000); await put('page.pdf', 'scan', 100_000); await put('film.mp4', 'video', 400_000); await put('talk.txt', 'transcript', 2000);
    await page.reload();
    await expect(rows).toHaveText([/^Converted1 file · 24 hours left293 KB$/, /^Compressed1 file/, /^Scans1 file/, /^Videos1 file/, /^Transcripts1 file/]);
    await expect(page.locator('.ac-used strong')).toHaveText('979 KB'); // all of it together
    await rows.filter({ hasText: 'Videos' }).click();
    await button(page, 'Delete film.mp4').click();
    await expect(rows).toHaveText([/^Converted/, /^Compressed/, /^Scans/, /^Transcripts/]);
    await expect(page.locator('.ac-used strong')).toHaveText('588 KB');
  });

  test('files that went to Google Drive are in the folders too', async ({ page }) => {
    await signIn(page, { plan: false });
    await page.route('**/api/account', async (r) => { const a = await (await r.fetch()).json(); await r.fulfill({ json: { ...a, saving: { to: 'drive', drive: { email: 'someone@example.com' } } } }); });
    await page.route('**/api/account/drive', (r) => r.fulfill({ json: { files: [{ id: 'a1', name: 'letter.pdf', size: 2048, by: 'convert' }, { id: 'b2', name: 'older.pdf', size: 4096, by: null }], more: false } }));
    await page.goto('/account');
    const rows = page.locator('#storage .ac-folder > button');
    await expect(rows).toHaveText(['Converted1 file · Google Drive2 KB', 'Google Drive1 file4 KB']);
    await expect(page.locator('.ac-used strong')).toHaveText('0 MB');
    await expect(page.getByText('Files in Google Drive stay, and take no room here.')).toBeVisible();
    await rows.first().click();
    await expect(page.getByRole('link', { name: 'Open letter.pdf in Google Drive' })).toHaveAttribute('href', 'https://drive.google.com/file/d/a1/view');
  });

  test.describe('when Google does not answer', () => {
    test.use({ allow: [/502/] });
    test('the rest of the account page is still there', async ({ page }) => {
      await signIn(page, { plan: false });
      await page.route('**/api/account', async (r) => { const a = await (await r.fetch()).json(); await r.fulfill({ json: { ...a, saving: { to: 'drive', drive: { email: 'someone@example.com' } } } }); });
      await page.route('**/api/account/drive', (r) => r.fulfill({ status: 502, json: { ok: false, message: 'Google Drive did not answer. Try again in a moment.', code: 'drive_failed' } }));
      await page.goto('/account');
      await expect(page.getByText('Google Drive did not answer. Try again in a moment.')).toBeVisible();
      await expect(page.locator('.ac-used')).toContainText('of 50 MB used');
    });
  });

  test('a name can be changed, and Google Drive says when it is not set up', async ({ page }) => {
    test.info().annotations.push({ type: 'note', description: 'The 503 is the expected answer.' });
    await signIn(page, { plan: false });
    await page.goto('/account');
    await button(page, 'Edit name').click();
    await page.getByLabel('Your name').fill('Ana Lee');
    await button(page, 'Save').click();
    await expect(page.locator('.ac-name')).toHaveText('Ana Lee');
    await expect(page.getByRole('radio', { name: 'Google Drive' })).toBeDisabled();
  });
});

test('the account page shows what was done here, to that person only', async ({ page }) => {
  await page.goto('/qr-code'); // signed out: nothing is noted
  await page.getByLabel('Web address').fill('example.com/before');
  await page.getByRole('link', { name: 'Download PNG' }).click();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('mysms.activity.')))).toEqual([]);

  const first = newEmail();
  await signIn(page, { email: first });
  await page.goto('/account');
  const mine = page.locator('#activity');
  await expect(mine).toContainText('Nothing yet');
  await page.goto('/');
  const png = await page.evaluate(() => { const c = Object.assign(document.createElement('canvas'), { width: 40, height: 30 }); c.getContext('2d')!.fillRect(0, 0, 40, 30); return c.toDataURL('image/png').split(',')[1]; });
  await page.locator('main input[type=file]').first().setInputFiles({ name: 'square.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.locator('.ws-pick select').selectOption('jpg');
  await page.locator('.ws-go').first().click();
  await expect(page.locator('.ws-file .ws-mark')).toHaveAttribute('data-status', 'done');
  await page.goto('/qr-code');
  for (const n of [1, 2]) {
    await page.getByLabel('Web address').fill(`example.com/${n}`);
    await expect(page.locator('.qr-sum')).toContainText(`example.com/${n}`);
    await page.getByRole('link', { name: 'Download PNG' }).click();
  }
  await page.goto('/account');
  await expect(mine.locator('.ac-did li')).toHaveText([/^3\s*jobs done$/, /^3\s*files made$/, /made in total$/]);
  await expect(mine.locator('.ac-bars li')).toHaveText([/QR code\s*2 times/, /Convert\s*1 time/]);
  await expect(mine.locator('.ac-last li').last()).toContainText('square.png');
  await expect(mine.locator('.ac-last li').last()).toContainText('Converted to JPG');
  // Messages count too, by what was done and never by what they say.
  await page.addInitScript(() => { Object.defineProperty(navigator, 'share', { value: async () => {} }); });
  await page.goto('/messages');
  const card = page.locator('.msg-card').first();
  await card.getByRole('button', { name: 'Copy' }).click();
  await card.getByRole('button', { name: 'Share' }).click();
  await card.locator('.msg-text').click();
  const picture = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save image' }).click();
  await picture;
  await page.locator('.mp-foot-actions').getByRole('button', { name: 'Share' }).click();
  await expect(page.locator('.mp-linkbar-input')).toHaveValue(/^http/);
  await page.goto('/account');
  await expect(mine.locator('.ac-last small').filter({ hasText: /Share link made|Picture saved|Shared|Copied/ })).toHaveText([/^Share link made/, /^Picture saved/, /^Shared/, /^Copied/]);
  expect(await page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('mysms.activity.')).join())).not.toContain('example.com');
  // Kept apart from the next person on this computer, without their address in the storage.
  expect(await page.evaluate(() => JSON.stringify(Object.entries(localStorage)))).not.toContain(first);
  await page.waitForLoadState('networkidle'); // or the open page would ask for its devices while signed out
  await page.context().clearCookies();
  await signIn(page, { email: newEmail() });
  await page.goto('/account');
  await expect(mine).toContainText('Nothing yet');
  await page.waitForLoadState('networkidle'); // or the open page would ask for its devices while signed out
  await page.context().clearCookies();
  await signIn(page, { email: first, plan: false }); // still has the plan from before
  // A damaged list never breaks the page. Its owner can clear it.
  await page.evaluate(() => {
    const [key, saved] = Object.entries(localStorage).find(([k]) => k.startsWith('mysms.activity.'))!;
    const list = JSON.parse(saved);
    localStorage.setItem(key, JSON.stringify({ ...list, bytes: null, last: [...list.last, null, 7, { at: 9e99, tool: 'x', what: 'x', name: 'impossible date' }] }));
  });
  await page.goto('/account');
  await expect(mine.locator('.ac-last li')).toHaveCount(6);
  await mine.getByRole('button', { name: 'Clear this list' }).click();
  await mine.getByRole('button', { name: 'Yes, clear it' }).click();
  await expect(mine).toContainText('Nothing yet');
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
  await expect(page).toHaveURL(/\/signup\?next=%2Fpricing$/);
  await signIn(page, { plan: false });
  await page.goto('/pricing');
  await expect(session(page)).toHaveText('Account');
  await expect(page.getByRole('link', { name: 'Sign up' })).toHaveCount(0);
  await expect(plan.getByRole('button', { name: 'Get the monthly plan' })).toBeVisible();
});

test('scans show up on the account page, and work with a tool that has gone keeps its name', async ({ page }) => {
  await signIn(page, { plan: false });
  await page.goto('/scan');
  await page.locator('main input[type=file]').first().setInputFiles(asPhoto('letter.jpg', await photo(page, 300, 400)));
  await page.getByRole('button', { name: 'Scan 1 page' }).click();
  await expect(page.locator('.ph-made .ws-result')).toBeVisible();
  // The list is written just after the result is shown.
  await page.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith('mysms.activity.') && localStorage.getItem(k)?.includes('letter-scan')));
  // A list from before, with a tool in it that is no longer there.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('mysms.activity.'))!; const list = JSON.parse(localStorage.getItem(key)!);
    list.tools['old-tool'] = 1; list.last.push({ at: list.last[0].at - 1, tool: 'old-tool', what: 'Old tool', name: 'before.jpg', files: 1, bytes: 9 });
    localStorage.setItem(key, JSON.stringify(list));
  });
  await page.goto('/account');
  await expect(page.locator('#activity .ac-bars li')).toHaveText([/Scan a document\s*1 time/, /Old tool\s*1 time/]);
  await expect(page.locator('#activity .ac-bars').getByRole('link', { name: 'Old tool' })).toHaveAttribute('href', '/');
  await expect(page.locator('#activity .ac-last li')).toHaveText([/letter-scan\.pdf.*Scanned 1 page/, /before\.jpg.*Old tool/]);
});

test('a device can be signed out from another one, and says so', async ({ page, browser, baseURL }) => {
  const email = await signIn(page, { plan: false });
  const phone = await (await browser.newContext({ baseURL, extraHTTPHeaders: connection() })).newPage();
  await phone.goto('/about');
  expect((await phone.request.post('/api/auth/sign-in/email', { data: { email, password: PASSWORD }, headers: { origin: baseURL!, ...connection() } })).ok()).toBe(true);
  await phone.goto('/account');
  await page.goto('/account');
  await expect(page.locator('.ac-device')).toHaveCount(2);
  await page.locator('.ac-device').getByRole('button', { name: /Sign out/ }).click();
  await expect(page.locator('.ac-done')).toContainText('is signed out');
  await expect(page.locator('.ac-device')).toHaveCount(1);
  await phone.waitForTimeout(5_200); // it asks at most every five seconds
  await phone.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(phone.getByText('You were signed out on this device.')).toBeVisible();
  await phone.context().close();
});
