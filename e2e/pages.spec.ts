import fs from 'node:fs';
import { expect, test } from './helpers';

const PAGES: Array<[string, RegExp]> = [
  ['/', /./], ['/messages', /^Messages$/], ['/messages/generate', /^Messages$/], ['/video-downloader', /^Video Studio$/], ['/about', /./],
  ['/tools', /^All tools$/], ['/tools/pictures', /^Picture tools$/], ['/tools/merge-pdf', /^Merge PDF$/], ['/tools/crop-picture', /^Crop picture$/], ['/tools/web', /^QR code$/], ['/tools/qr-code', /^QR code$/],
];

for (const [path, heading] of PAGES) {
  test(`${path} loads directly and after a refresh`, async ({ page }) => {
    for (const go of [() => page.goto(path), () => page.reload()]) {
      expect((await go())!.status()).toBe(200);
      await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(heading);
      // Nothing may push the page sideways on a phone.
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    }
  });
}

test('missing pages show the 404 view, missing API routes are JSON', async ({ page, request }) => {
  await page.goto('/no/such/page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to home' }).click();
  await expect(page).toHaveURL('/');
  const api = await request.get('/api/no-such-route');
  expect(api.status()).toBe(404);
  expect(api.headers()['content-type']).toContain('application/json');
});

test('navigation moves between tools', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('link', { name: 'Video' }).click();
  await expect(page).toHaveURL('/video-downloader');
  await nav.getByRole('link', { name: 'Messages' }).click();
  await expect(page.getByRole('heading', { name: 'Messages', level: 1 })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Video Studio' })).toBeVisible();
});

test('messages can be browsed, copied and shared without signing in', async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(navigator, 'share', { value: async (d: ShareData) => { (window as unknown as { shared: unknown }).shared = d; } }); });
  await page.goto('/messages');
  const cards = page.locator('.msg-card');
  await expect(cards.first()).toBeVisible();
  const all = await cards.count();
  await page.getByRole('button', { name: /^Wishes/ }).click();
  await expect.poll(() => cards.count()).toBeLessThan(all);
  const text = await cards.first().locator('.msg-text').innerText();
  await cards.first().getByRole('button', { name: 'Copy' }).click();
  await expect(cards.first().getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  await cards.first().getByRole('button', { name: 'Share' }).click();
  expect(await page.evaluate(() => (window as unknown as { shared: unknown }).shared)).toEqual({ text });
});

test('image conversion stays in the browser', async ({ page }) => {
  await page.goto('/');
  const png = await page.evaluate(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 40, height: 30 });
    c.getContext('2d')!.fillRect(0, 0, 40, 30);
    return c.toDataURL('image/png').split(',')[1];
  });
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET') sent.push(r.url()); });
  await page.locator('input[type=file]').first().setInputFiles({ name: 'square.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.locator('.ws-go').first().click();
  const saved = page.waitForEvent('download');
  await page.locator('a[download="square.jpg"]').first().click();
  await expect(page.locator('.ws-file .ws-mark')).toHaveAttribute('data-status', 'done');
  const file = await saved;
  expect(file.suggestedFilename()).toBe('square.jpg');
  expect([...fs.readFileSync(await file.path()).subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  expect(sent).toEqual([]);
});

test('files that cannot be converted are refused in plain words, and never sent', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET') sent.push(r.url()); });
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles([{ name: 'app.private-key.pem', mimeType: 'application/x-pem-file', buffer: Buffer.from('x') }, { name: 'setup.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('x') }]);
  await expect(page.getByRole('alert')).toContainText('app.private-key.pem looks like a private key');
  await expect(page.getByRole('alert')).toContainText('setup.exe can’t be converted here');
  await expect(page.locator('.ws-file')).toHaveCount(0);
  expect(sent).toEqual([]);
});

test('a large video is not refused while the page is still learning its limits', async ({ page }, info) => {
  const file = info.outputPath('large.mp4');
  fs.writeFileSync(file, Buffer.alloc(120 * 1024 * 1024)); // over the 100 MB of a copy without its server
  await page.route('**/api/config', async (route) => { await new Promise((r) => setTimeout(r, 3000)); await route.continue(); });
  await page.goto('/video-downloader');
  await page.locator('input[type=file]').setInputFiles(file);
  await expect(page.getByRole('button', { name: 'Transcribe', exact: true })).toBeVisible();
  await expect(page.locator('.ws-notice', { hasText: 'Please choose one under' })).toHaveCount(0);
  fs.rmSync(file);
});

test('a long file name keeps every control on the screen, and a bad file shows a cross', async ({ page }) => {
  await page.goto('/');
  const name = `${'a very long file name that keeps going '.repeat(4)}.png`;
  await page.locator('input[type=file]').first().setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from('not an image') });
  const width = page.viewportSize()!.width;
  for (const part of ['.ws-file', '.ws-file .ws-pick', '.ws-file .ws-x', '.ws-file .ws-mark', '.ws-go', '.ws-side .ws-panel', '.ws-settings']) {
    const box = (await page.locator(part).first().boundingBox())!;
    expect(box.x, part).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, part).toBeLessThanOrEqual(width);
  }
  await page.locator('.ws-go').first().click();
  await expect(page.locator('.ws-file .ws-mark')).toHaveAttribute('data-status', 'error');
  await expect(page.locator('.ws-file .ws-err')).toBeVisible();
  await expect(page.locator('.ws-go').first()).toBeEnabled(); // it can be tried again
});

test('the live site is blue and a copy on this machine is green', async ({ page }) => {
  const colour = process.env.E2E_BASE_URL ? 'rgb(77, 141, 255)' : 'rgb(52, 199, 123)';
  for (const path of ['/', '/messages', '/signin']) {
    await page.goto(path);
    await expect(page.locator('.ws-brand-icon').first(), path).toHaveCSS('background-color', colour);
  }
});

test('the top bar lines up with the sidebar and stays; the footer rests at the bottom', async ({ page }) => {
  for (const path of ['/about', '/', '/messages', '/pricing']) {
    await page.goto(path);
    const bar = page.getByRole('navigation', { name: 'Site navigation and account' });
    await expect(bar.getByRole('link', { name: 'Pricing' })).toBeVisible();
    await expect(page.locator('h1').first()).toBeVisible();
    // Footer against the bottom of the screen, or against the tab bar on phones and tablets.
    await expect.poll(() => page.evaluate(() => {
      scrollTo(0, document.documentElement.scrollHeight);
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const side = innerWidth > 1024;
      const [bar, frame, foot, tabs] = ['.ws-topbar', '.ws-shell-header', '.ws-foot', 'nav.ws-top'].map(box);
      return {
        lined: Math.abs(side ? bar.left - frame.right : bar.bottom - frame.bottom) < 1,
        stays: Math.abs(bar.top) < 1,
        bottom: Math.abs(foot.bottom - (side ? innerHeight : tabs.top)) < 1.5,
        fits: document.documentElement.scrollWidth <= innerWidth,
      };
    }), path).toEqual({ lined: true, stays: true, bottom: true, fits: true });
  }
  await page.locator('.ws-foot').getByRole('link', { name: 'About' }).click();
  await expect(page).toHaveURL(/\/about$/);
});
