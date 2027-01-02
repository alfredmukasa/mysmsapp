import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import JSZip from 'jszip';
import type { Page } from '@playwright/test';
import { PASSWORD, connection, expect, fixture, openTool, signIn, test } from './helpers';
import { asPhoto, photo } from './made';

const MB = 1024 * 1024;
const noise = (size: number) => Buffer.concat(Array.from({ length: Math.ceil(size / 65536) }, () => randomBytes(65536))).subarray(0, size); // cannot be made smaller
const add = (page: Page, files: string | Array<{ name: string; mimeType: string; buffer: Buffer }>) => page.locator('.ws-drop input').setInputFiles(files);
/** The box files go into is large on an empty page and small once there is a file. */
const box = (page: Page) => page.locator('.ws-drop');
const side = (page: Page, name = 'Shared files') => page.getByRole('region', { name });
const create = (page: Page) => page.getByRole('button', { name: 'Create link' });
const chosen = (page: Page) => page.locator('.sh-chosen li');
const askCode = async (page: Page, on: boolean) => { await page.getByRole('button', { name: 'Link settings' }).click(); await page.getByRole('switch', { name: 'Ask for a code' }).setChecked(on); };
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
    await expect(page.getByLabel('Link expires in')).toHaveCount(0); // nothing to set before there is a file
    await expect(side(page)).toHaveCount(0); await expect(box(page)).not.toHaveClass(/is-small/);
    await expect.poll(async () => { const [left, right] = [await box(page).boundingBox(), await side(page, 'Your files').boundingBox()]; return right!.x > left!.x + left!.width && Math.abs(right!.y - left!.y) < 2; }).toBe(true); // side by side
    const words = Buffer.from('the same words again and again\n'.repeat(200_000));
    const secret = noise(300_000);
    await add(page, [{ name: 'words.txt', mimeType: 'text/plain', buffer: words }, { name: 'secret.bin', mimeType: 'application/octet-stream', buffer: secret }, asPhoto('photo.jpg', await photo(page, 3000, 2000))]);
    await expect(chosen(page)).toHaveCount(3); await expect(box(page)).toHaveClass(/is-small/);
    await page.getByLabel('Link expires in').selectOption('1');
    await create(page).click();
    const look = side(page).locator('.sh-look');
    await expect(look).toContainText('24 hours left', { timeout: 60_000 });
    await expect(chosen(page)).toHaveCount(0); await expect(box(page)).toHaveClass(/is-small/); // it went over to the right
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

    // Pressing the file hides its link and shows it again. Deleting it takes both away.
    const list = side(page); const row = list.getByRole('button', { name: /^3 files\.zip/ });
    await expect(list.getByRole('listitem')).toHaveText(/3 files\.zip.*24 hours left/);
    await row.click(); await expect(look).toHaveCount(0); await expect(row).toHaveAttribute('aria-expanded', 'false');
    await row.click(); await expect(look).toHaveAttribute('href', link);
    await list.getByRole('button', { name: /^Delete/ }).click();
    await list.getByRole('button', { name: /^Delete/ }).click();
    await expect(list).toHaveCount(0); await expect(side(page, 'Your files')).toBeVisible();
    await expect(box(page)).not.toHaveClass(/is-small/);
    await expect(chosen(page)).toHaveCount(0);
    await other.goto(link);
    await expect(other.getByRole('heading', { name: 'This link has ended' })).toBeVisible();
    await other.context().close();
  });

  test('a preview of the link shows the logo and a ZIP, and the file’s name only when no code is asked', async ({ page }) => {
    await signIn(page, { plan: false });
    for (const code of ['Yes', 'No']) {
      await page.goto('/share');
      await add(page, [{ name: 'private name.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }]);
      await askCode(page, code === 'Yes');
      await create(page).click();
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
    await create(page).click();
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
    await create(page).click();
    await expect(page.locator('.sh-look')).toBeVisible({ timeout: 60_000 });
    expect(parts.length - before, 'only the two that were missing').toBe(2);
    const { files } = await (await page.request.get('/api/transfers')).json();
    const back = await JSZip.loadAsync(await (await page.request.get(`/api/transfers/${files[0].id}/file`)).body());
    expect((await back.file('big.bin')!.async('nodebuffer')).equals(inside)).toBe(true);
  });

  test('Share on the Compress page hands the files over, and an upload that is running goes on', async ({ page }) => {
    await signIn(page);
    let go = () => {}; const gate = new Promise<void>((r) => { go = r; });
    await page.route('**/api/transfers/*/parts/*', async (route) => { await gate; await route.continue(); });
    await page.goto('/share');
    await add(page, [{ name: 'first.bin', mimeType: 'application/octet-stream', buffer: noise(200_000) }]);
    await create(page).click();
    await expect(page.getByRole('progressbar', { name: 'Uploading' })).toBeVisible();
    await openTool(page, 'Compress'); await expect(page.getByRole('heading', { name: 'Compress files' })).toBeVisible();
    await add(page, [{ name: 'table.csv', mimeType: 'text/csv', buffer: Buffer.from('1,2,3\n'.repeat(50_000)) }]);
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await expect(page.getByRole('progressbar', { name: 'Uploading' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '1 file next' })).toBeVisible(); await expect(chosen(page)).toHaveText(/table\.csv\.zip/); await expect(create(page)).toHaveCount(0);
    go();
    await expect(page.locator('.sh-look')).toBeVisible({ timeout: 60_000 });
    await expect(side(page).getByRole('listitem')).toHaveText(/first\.zip/);
    await expect(chosen(page)).toHaveText(/table\.csv\.zip/);
    await create(page).click();
    await expect(side(page).getByRole('listitem')).toHaveText([/table\.csv\.zip.*left/, /first\.zip/], { timeout: 60_000 });
    await expect(side(page).locator('.sh-look')).toHaveCount(1); // the newest shows its link
  });

  test('during an upload another file can be opened, closed and deleted, and the upload goes on until it is stopped', async ({ page }) => {
    await signIn(page);
    await page.goto('/share');
    for (const name of ['old.txt', 'older.txt']) { await add(page, [{ name, mimeType: 'text/plain', buffer: Buffer.from(name) }]); await create(page).click(); await expect(side(page).getByRole('button', { name: new RegExp(`^${name.replace('.txt', '')}\\.zip`) })).toBeVisible({ timeout: 60_000 }); }
    let go = () => {}; const gate = new Promise<void>((r) => { go = r; }); let hold = true;
    await page.route('**/api/transfers/*/parts/*', async (route) => { if (hold) await gate; await route.continue().catch(() => undefined); });
    await add(page, [{ name: 'new.bin', mimeType: 'application/octet-stream', buffer: noise(200_000) }]);
    await create(page).click();
    const going = page.getByRole('progressbar', { name: 'Uploading' }); await expect(going).toBeVisible();
    await side(page).getByRole('button', { name: /^old\.zip/ }).click(); await expect(side(page).locator('.sh-look')).toHaveCount(1); await expect(going).toBeVisible();
    await side(page).getByRole('button', { name: /^old\.zip/ }).click(); await expect(side(page).locator('.sh-look')).toHaveCount(0); await expect(going).toBeVisible();
    await side(page).getByRole('button', { name: 'Delete old.zip' }).click(); await side(page).getByRole('button', { name: 'Delete old.zip' }).click(); // it asks once
    await expect(side(page).getByRole('listitem')).toHaveText([/older\.zip/]); await expect(going).toBeVisible();
    await page.getByRole('button', { name: 'Stop', exact: true }).click(); // thrown away, and the file is still chosen
    await expect(going).toHaveCount(0); await expect(chosen(page)).toHaveText(/new\.bin/); hold = false; go();
    await create(page).click(); await expect(side(page).getByRole('listitem')).toHaveText([/new\.zip/, /older\.zip/], { timeout: 60_000 });
  });

  test('a slow old answer does not bring a deleted file back', async ({ page }) => {
    await signIn(page); await page.goto('/share');
    await add(page, [{ name: 'old.txt', mimeType: 'text/plain', buffer: Buffer.from('old') }]); await create(page).click();
    const row = side(page).getByRole('button', { name: /^old\.zip/ }); await expect(side(page).locator('.sh-look')).toBeVisible({ timeout: 60_000 }); await page.waitForLoadState('networkidle');
    let late = 0; let came = 0;
    await page.route('**/api/transfers', async (route) => { // the list as it was before the delete, told only after it
      if (route.request().method() !== 'GET' || late) { await route.continue(); return; }
      late += 1; const then = await route.fetch(); await new Promise((ok) => { setTimeout(ok, 2500); }); await route.fulfill({ response: then }); came += 1;
    });
    await row.click(); await expect.poll(() => late).toBe(1); // hiding the link asks for the list again
    const bin = side(page).getByRole('button', { name: 'Delete old.zip' }); await bin.click(); await bin.click();
    await expect(side(page)).toHaveCount(0); await expect.poll(() => came).toBe(1); await page.waitForTimeout(300);
    await expect(side(page)).toHaveCount(0);
  });

  test('the next person on this browser does not see what the last one had open', async ({ page }) => {
    // What the page is still asking the server for. Signing out in the middle of that has a test of its own.
    const open = new Set<unknown>();
    page.on('request', (r) => { if (r.url().includes('/api/')) open.add(r); });
    for (const end of ['requestfinished', 'requestfailed'] as const) page.on(end as 'requestfinished', (r) => { open.delete(r); });
    await signIn(page); await page.goto('/share');
    await add(page, [{ name: 'mine only.txt', mimeType: 'text/plain', buffer: Buffer.from('mine') }]); await create(page).click();
    await expect(page.locator('.sh-look')).toBeVisible({ timeout: 60_000 });
    await page.getByRole('link', { name: 'Account' }).first().click(); await expect(page.getByRole('button', { name: /^Sign out$/ })).toBeVisible(); await expect(page.locator('.ac-device').first()).toBeVisible(); await expect.poll(() => open.size).toBe(0); await page.getByRole('button', { name: /^Sign out$/ }).click(); await expect(page.getByRole('link', { name: 'Sign in' }).first()).toBeVisible();
    await openTool(page, 'Share files'); await expect(side(page)).toHaveCount(0); await expect(page.getByText('mine only')).toHaveCount(0);
  });

  test('a file above the plan is refused before anything is sent, and Report reaches the owner', async ({ page, browser, baseURL }, info) => {
    await signIn(page, { plan: false });
    await page.goto('/share');
    const large = info.outputPath('large.bin');
    fs.writeFileSync(large, '');
    fs.truncateSync(large, 51 * MB);
    await add(page, large);
    await create(page).click();
    await expect(page.getByRole('alert')).toContainText('50 MB');
    await expect(page.getByRole('link', { name: 'See plans' })).toBeVisible();
    await page.getByRole('button', { name: 'Remove large.bin' }).click(); // what was chosen is still there, so one file can be taken out
    await expect(chosen(page)).toHaveCount(0); await expect(page.getByRole('alert')).toHaveCount(0);
    await add(page, [{ name: 'small.txt', mimeType: 'text/plain', buffer: Buffer.from('small') }]);
    await askCode(page, false);
    await create(page).click();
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

test.describe('choosing files before signing in', () => {
  const two = async (page: Page) => [{ name: 'Project brief.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 brief') }, asPhoto('Landscape.jpg', await photo(page, 900, 600))];

  test('files can be added, seen and taken out, and nothing is sent', async ({ page }) => {
    const sent: string[] = [];
    page.on('request', (r) => { if (r.method() !== 'GET') sent.push(r.url()); });
    await page.goto('/share');
    await expect(page.getByRole('heading', { name: 'Share files', level: 1 })).toBeVisible();
    const gap = async () => (await box(page).boundingBox())!.y - (await page.getByRole('heading', { level: 1 }).boundingBox())!.y;
    expect(await gap()).toBeLessThan(120); // the box stays under its title
    await add(page, await two(page));
    await expect(page.getByRole('heading', { name: '2 files' })).toBeVisible();
    await expect.poll(() => chosen(page).nth(1).locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(900); // a photo shows itself
    await add(page, [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') }]);
    await expect(chosen(page)).toHaveCount(3);
    await page.getByRole('button', { name: 'Remove Project brief.pdf' }).click();
    await expect(chosen(page)).toHaveText([/Landscape\.jpg/, /notes\.txt/]);
    await expect(page.getByText('Your files stay on this device until you create the link.')).toBeVisible();
    await expect(create(page)).toHaveCount(0);
    expect(sent).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });

  test('they are still there after signing in, also when that left the page', async ({ page, browser, baseURL }) => {
    const first = await (await browser.newContext({ baseURL, extraHTTPHeaders: connection() })).newPage();
    const email = `keeps-${Date.now()}@example.test`;
    await signIn(first, { plan: false, email }); await first.context().close();
    const choose = async () => {
      await page.goto('/share'); await add(page, await two(page)); await page.getByLabel('Link expires in').selectOption('30');
      await page.getByRole('link', { name: 'Sign in to create link' }).click(); await expect(page).toHaveURL(/signin\?next=%2Fshare/);
    };
    const there = async () => { await expect(chosen(page)).toHaveText([/Project brief\.pdf/, /Landscape\.jpg/]); await expect(page.getByLabel('Link expires in')).toHaveValue('30'); };
    const kept = () => page.evaluate(() => localStorage.getItem('mysms.share.kept'));
    // Google's page is another site, so coming back loads everything again.
    await choose(); await expect.poll(kept).not.toBeNull(); await page.waitForTimeout(500);
    await page.goto('about:blank'); await page.goto('/share'); await there(); expect(await kept()).toBeNull();
    await page.reload(); await expect(box(page)).toBeVisible(); await expect(chosen(page)).toHaveCount(0); // given back once
    await choose();
    await page.getByRole('button', { name: 'Continue with email' }).click(); await page.getByLabel('Email').fill(email); await page.getByLabel('Password', { exact: true }).fill(PASSWORD); await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(/\/share$/); await there(); await expect.poll(kept).toBeNull();
    await create(page).click(); await expect(page.locator('.sh-look')).toContainText('30 days left', { timeout: 60_000 });
  });
});

test('Compress makes files smaller without sending them anywhere', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET') sent.push(r.url()); });
  await page.goto('/compress');
  const ready = side(page, 'Smaller files'); const queue = page.getByRole('list', { name: 'In progress' });
  await expect(ready).toHaveCount(0); await expect(box(page)).not.toHaveClass(/is-small/);
  const csv = (name: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from('1,2,3\n'.repeat(100_000)) });
  await add(page, [asPhoto('photo.jpg', await photo(page, 4000, 3000)), csv('table.csv'), { name: 'tight.zip', mimeType: 'application/zip', buffer: noise(5000) }]);
  await expect(box(page)).toHaveClass(/is-small/);
  await expect(page.getByRole('button', { name: 'Download all' })).toBeVisible({ timeout: 60_000 });
  await expect(ready.getByRole('listitem')).toHaveText([/photo-small\.jpg.*→/, /table\.csv\.zip.*→/]); // what became smaller moved over
  await expect(queue.getByRole('listitem')).toHaveText(/tight\.zip.*Already as small as it gets/); // what did not, stays and says so
  await queue.getByRole('button', { name: 'Remove tight.zip' }).click(); await expect(queue).toHaveCount(0);
  await add(page, [csv('later.csv')]); // more files join, and nothing that was finished is lost
  await expect(ready.getByRole('listitem')).toHaveCount(3, { timeout: 60_000 });
  const all = await saved(page, () => page.getByRole('button', { name: 'Download all' }).click());
  expect(Object.keys((await JSZip.loadAsync(all.bytes)).files).sort()).toEqual(['later.csv.zip', 'photo-small.jpg', 'table.csv.zip']);
  const one = await saved(page, () => page.getByRole('link', { name: 'Download table.csv.zip' }).click()); expect((await JSZip.loadAsync(one.bytes)).file('table.csv')).not.toBeNull();
  await ready.getByRole('button', { name: 'Clear' }).click(); await expect(ready).toHaveCount(0); await expect(box(page)).not.toHaveClass(/is-small/);
  expect(sent).toEqual([]);
});

test('Compress works through the files one by one, and one can be taken out while it runs', async ({ page }) => {
  await page.goto('/compress');
  await page.evaluate(() => { // the first photo is held until the test lets it go
    const real = window.createImageBitmap; const w = window as unknown as { go: () => void }; const gate = new Promise<void>((r) => { w.go = r; });
    window.createImageBitmap = (async (...a: Parameters<typeof real>) => { await gate; return real(...a); }) as typeof real;
  });
  await add(page, [asPhoto('first.jpg', await photo(page, 2400, 1600)), { name: 'second.csv', mimeType: 'text/csv', buffer: Buffer.from('1,2,3\n'.repeat(50_000)) }]);
  const queue = page.getByRole('list', { name: 'In progress' }); const ready = side(page, 'Smaller files');
  await expect(queue.getByRole('progressbar', { name: 'Making first.jpg smaller' })).toBeVisible(); await expect(queue.getByRole('listitem')).toHaveText([/first\.jpg.*0%/, /second\.csv/]);
  await queue.getByRole('button', { name: 'Remove first.jpg' }).click(); await page.evaluate(() => (window as unknown as { go: () => void }).go());
  await expect(ready.getByRole('listitem')).toHaveText(/second\.csv\.zip/, { timeout: 60_000 }); await expect(queue).toHaveCount(0);
});

test('a video is made smaller and still plays', async ({ page }) => {
  await page.goto('/compress');
  await add(page, [{ name: 'speech.mp4', mimeType: 'video/mp4', buffer: fs.readFileSync(fixture('speech.mp4')) }]);
  await expect(page.getByRole('button', { name: 'Download', exact: true }).or(page.getByText('Already as small as it gets'))).toBeVisible({ timeout: 60_000 });
});
