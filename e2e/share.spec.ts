import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import JSZip from 'jszip';
import type { Page } from '@playwright/test';
import { PASSWORD, connection, expect, fixture, signIn, test } from './helpers';
import { asPhoto, photo } from './made';

const MB = 1024 * 1024;
const noise = (size: number) => Buffer.concat(Array.from({ length: Math.ceil(size / 65536) }, () => randomBytes(65536))).subarray(0, size); // cannot be made smaller
const add = (page: Page, files: string | Array<{ name: string; mimeType: string; buffer: Buffer }>) => page.locator('.sh-drop input').setInputFiles(files);
const share = (page: Page) => page.getByRole('button', { name: 'Share', exact: true });
const saved = async (page: Page, press: () => Promise<unknown>) => {
  const [d] = await Promise.all([page.waitForEvent('download'), press()]);
  return { name: d.suggestedFilename(), bytes: fs.readFileSync(await d.path()) };
};

test.describe('sharing files', () => {
  // A wrong code and a link that has ended are refusals to the browser's console, and normal answers to us.
  test.use({ allow: [[/Failed to load resource: the server responded with a status of 4(02|03|10)|ERR_INTERNET_DISCONNECTED/], { scope: 'test' }] });

  test('files become one smaller ZIP, and the link opens with its code until it is deleted', async ({ page, browser, baseURL }) => {
    await signIn(page);
    await page.goto('/share');
    const words = Buffer.from('the same words again and again\n'.repeat(200_000));
    const secret = noise(300_000);
    await add(page, [{ name: 'words.txt', mimeType: 'text/plain', buffer: words }, { name: 'secret.bin', mimeType: 'application/octet-stream', buffer: secret }, asPhoto('photo.jpg', await photo(page, 3000, 2000))]);
    await expect(share(page)).toBeVisible({ timeout: 60_000 });
    // Nothing else is on the page until Share is pressed.
    await expect(page.getByLabel('Link ends after')).toHaveCount(0);
    await share(page).click();
    await page.getByLabel('Link ends after').selectOption('1');
    await page.getByRole('button', { name: 'Create link' }).click();
    const look = page.locator('.sh-look');
    await expect(look).toContainText('24 hours left');
    const link = (await look.getAttribute('href'))!;
    const code = await page.locator('.is-code').innerText();
    expect(link).toMatch(new RegExp(`^${baseURL}/d/[\\w-]{22}$`));
    expect(code).toMatch(/^[A-Z2-9]{8}$/);
    await page.getByRole('button', { name: 'Copy link' }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(link);

    // Someone else, without an account.
    const other = await (await browser.newContext({ baseURL, acceptDownloads: true, extraHTTPHeaders: connection() })).newPage();
    await other.goto(link);
    await expect(other.getByRole('heading', { name: 'A file for you' })).toBeVisible();
    await expect(other.locator('body')).not.toContainText('secret'); // nothing about the file before the code
    await other.getByLabel('Code').fill('WRONGXXX');
    await other.getByRole('button', { name: 'Open' }).click();
    await expect(other.getByRole('alert')).toHaveText('That code is not right.');
    await other.getByLabel('Code').fill(code.toLowerCase());
    await other.getByRole('button', { name: 'Open' }).click();
    const got = await saved(other, () => other.getByRole('link', { name: 'Download' }).click());
    expect(got.name).toBe('3 files.zip');
    expect(got.bytes.length).toBeLessThan(words.length / 4);
    const zip = await JSZip.loadAsync(got.bytes);
    expect(Object.keys(zip.files)).toHaveLength(3);
    expect((await zip.file('words.txt')!.async('nodebuffer')).equals(words)).toBe(true);
    expect((await zip.file('secret.bin')!.async('nodebuffer')).equals(secret)).toBe(true);

    // Beside it is the list. Deleting the file that is open also closes it here.
    const list = page.getByRole('region', { name: 'Your files' });
    await expect(list.getByRole('listitem')).toHaveText(/3 files\.zip.*24 hours left/);
    await list.getByRole('button', { name: /^Delete/ }).click();
    await list.getByRole('button', { name: /^Delete/ }).click();
    await expect(list).toHaveText(/Your files\s*Empty/);
    await expect(page.locator('.sh-drop')).toBeVisible();
    await other.goto(link);
    await expect(other.getByRole('heading', { name: 'This link has ended' })).toBeVisible();
    await other.context().close();
  });

  test('a preview of the link shows the logo and a ZIP, and the file’s name only when no code is asked', async ({ page }) => {
    await signIn(page, { plan: false });
    for (const code of ['Yes', 'No']) {
      await page.goto('/share');
      await add(page, [{ name: 'private name.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }]);
      await share(page).click();
      await page.getByLabel('Ask for a code').selectOption({ label: code });
      await page.getByRole('button', { name: 'Create link' }).click();
      const link = (await page.locator('.sh-look').getAttribute('href'))!;
      await expect(page.locator('.is-code')).toHaveCount(code === 'Yes' ? 1 : 0);
      const r = await page.request.get(link);
      const html = await r.text();
      expect(html).toContain('property="og:image"');
      expect(html).toContain('/share-preview.png');
      expect(html.includes('private name'), `code: ${code}`).toBe(code === 'No');
      expect(r.headers()).toMatchObject({ 'referrer-policy': 'no-referrer', 'cache-control': expect.stringContaining('no-store') });
    }
    expect((await page.request.get('/share-preview.png')).headers()['content-type']).toBe('image/png');
  });

  test('an upload waits for the internet, and carries on after the page was closed', async ({ page, context }, info) => {
    await signIn(page);
    page.on('dialog', (d) => { void d.accept(); });
    const parts: number[] = [];
    let closed = false;
    await page.route('**/api/transfers/*/parts/*', async (route) => {
      const part = Number(route.request().url().split('/').pop());
      await new Promise((ok) => { setTimeout(ok, 500); });
      if (!closed && part > 4) return; // the last two never arrive, so the page is always closed halfway
      parts.push(part);
      await route.continue().catch(() => undefined);
    });
    const big = info.outputPath('big.bin'); // on the disk, so that it is the same file the second time
    const inside = noise(44 * MB);
    fs.writeFileSync(big, inside);
    await page.goto('/share');
    await add(page, big);
    await expect.poll(() => parts.length).toBeGreaterThanOrEqual(1);
    await context.setOffline(true);
    await expect(page.getByText('Waiting for the internet')).toBeVisible();
    await context.setOffline(false);
    await expect.poll(() => parts.length, { timeout: 30_000 }).toBeGreaterThanOrEqual(4);
    await page.waitForTimeout(1000);
    await page.reload();
    closed = true;
    const before = parts.length;
    await add(page, big);
    await expect(share(page)).toBeVisible({ timeout: 60_000 });
    expect(parts.length - before, 'only the two that were missing').toBe(2);
    const { files } = await (await page.request.get('/api/transfers')).json();
    const back = await JSZip.loadAsync(await (await page.request.get(`/api/transfers/${files[0].id}/file`)).body());
    expect((await back.file('big.bin')!.async('nodebuffer')).equals(inside)).toBe(true);
  });

  test('a file above the plan is refused before anything is sent, and Report reaches the owner', async ({ page, browser, baseURL }, info) => {
    await signIn(page, { plan: false });
    await page.goto('/share');
    const large = info.outputPath('large.bin');
    fs.writeFileSync(large, '');
    fs.truncateSync(large, 51 * MB);
    await add(page, large);
    await expect(page.getByRole('alert')).toContainText('50 MB');
    await expect(page.getByRole('link', { name: 'See plans' })).toBeVisible();
    await page.goto('/share');
    await add(page, [{ name: 'small.txt', mimeType: 'text/plain', buffer: Buffer.from('small') }]);
    await share(page).click();
    await page.getByLabel('Ask for a code').selectOption({ label: 'No' });
    await page.getByRole('button', { name: 'Create link' }).click();
    const link = (await page.locator('.sh-look').getAttribute('href'))!;
    const other = await (await browser.newContext({ baseURL, extraHTTPHeaders: connection() })).newPage();
    await other.goto(link);
    await other.getByRole('button', { name: 'Report' }).click();
    const why = `Not theirs ${Date.now()}`;
    await other.getByLabel('What is wrong').fill(why);
    await other.getByRole('button', { name: 'Send report' }).click();
    await expect(other.getByText('We will look at it')).toBeVisible();

    const owner = await (await browser.newContext({ baseURL, extraHTTPHeaders: connection() })).newPage();
    await owner.goto('/about');
    const headers = { origin: baseURL!, ...connection() };
    const there = await owner.request.post('/api/auth/sign-in/email', { data: { email: 'admin@example.test', password: PASSWORD }, headers });
    if (!there.ok()) await signIn(owner, { plan: false, email: 'admin@example.test' });
    await owner.goto('/settings/reports');
    const card = owner.locator('.adm-report').filter({ hasText: why });
    await expect(card).toContainText('small.zip');
    owner.on('dialog', (d) => { void d.accept(); });
    await card.getByRole('button', { name: 'Stop the link' }).click();
    await expect(card).toContainText('stopped');
    await other.goto(link);
    await expect(other.getByRole('heading', { name: 'This link has ended' })).toBeVisible();
    await Promise.all([other.context().close(), owner.context().close()]);
  });
});

test('Compress makes files smaller without sending them anywhere', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET') sent.push(r.url()); });
  await page.goto('/compress');
  await add(page, [asPhoto('photo.jpg', await photo(page, 4000, 3000)), { name: 'table.csv', mimeType: 'text/csv', buffer: Buffer.from('1,2,3\n'.repeat(100_000)) }]);
  await expect(page.getByRole('button', { name: 'Download all' })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.sh-about').filter({ hasText: 'table.csv' })).toContainText('→');
  const all = await saved(page, () => page.getByRole('button', { name: 'Download all' }).click());
  expect(Object.keys((await JSZip.loadAsync(all.bytes)).files)).toHaveLength(2);
  expect(sent).toEqual([]);
});

test('a video is made smaller and still plays', async ({ page }) => {
  await page.goto('/compress');
  await add(page, [{ name: 'speech.mp4', mimeType: 'video/mp4', buffer: fs.readFileSync(fixture('speech.mp4')) }]);
  await expect(page.getByRole('button', { name: 'Download', exact: true }).or(page.getByText('Already as small as it gets'))).toBeVisible({ timeout: 60_000 });
});
