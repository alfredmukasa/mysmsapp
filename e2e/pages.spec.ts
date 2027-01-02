import fs from 'node:fs';
import { expect, openMenu, openTool, test } from './helpers';
import { asPhoto, facePhoto } from './made';

const PAGES: Array<[string, RegExp]> = [
  ['/', /./], ['/messages', /^Messages$/], ['/messages/generate', /^Messages$/], ['/video-downloader', /^Video Studio$/], ['/about', /./],
  ['/scan', /^Scan a document$/], ['/qr-code', /^QR code$/], ['/share', /^(Share files safely|Sharing files is off right now)$/], ['/compress', /^Compress files$/], ['/tools/web', /^QR code$/], ['/tools', /./], ['/passport-photo', /^Convert Any File$/],
];

test('the address with www in front leads to the one without it, and keeps the page', async ({ browser, baseURL }) => {
  test.skip(!/localhost/.test(baseURL!), 'this copy has no second address');
  const other = await browser.newPage();
  await other.goto(`${baseURL!.replace('://', '://www.')}/about?a=1`);
  await expect(other).toHaveURL(`${baseURL}/about?a=1`);
  await expect(other.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await other.close();
});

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

test('a page with nothing on it yet has the box on the left, and a container of the same height on the right', async ({ page }) => {
  const wide = page.viewportSize()!.width > 900;
  for (const path of ['/', '/scan', '/video-downloader', '/compress']) {
    await page.goto(path);
    const [drop, side] = [page.locator('.ws-drop'), page.locator('.sh-side')];
    await expect(drop).toBeVisible();
    if (!wide) { await expect(side).toBeHidden(); continue; } // empty folders would only be in the way there
    // The boxes slide into place when a page opens.
    await expect.poll(async () => Math.abs((await drop.boundingBox())!.y - (await side.boundingBox())!.y), { message: path }).toBeLessThan(2);
    const [a, b] = [(await drop.boundingBox())!, (await side.boundingBox())!];
    expect(b.x, path).toBeGreaterThan(a.x + a.width);
    expect(Math.abs(a.height - b.height), path).toBeLessThan(2);
    expect(a.width / b.width, path).toBeGreaterThan(1.2);
  }
});

test('the picture editor fits the screen, with nothing cut off', async ({ page }) => {
  await page.goto('/');
  const png = await page.evaluate(() => { const c = Object.assign(document.createElement('canvas'), { width: 900, height: 600 }); c.getContext('2d')!.fillRect(0, 0, 900, 600); return c.toDataURL('image/png').split(',')[1]; });
  await page.locator('main input[type=file]').first().setInputFiles({ name: 'night.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  for (const job of ['resize', 'crop', 'rotate']) {
    await page.locator('.ws-pick select').selectOption(job);
    await expect(page.locator('.tl-crop canvas')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.locator('.ws-side').evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
  }
});

test('scanning fits the screen', async ({ page }) => {
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.goto('/scan');
  // What the “i” says stays inside the window, wherever the “i” is.
  const tips = async () => {
    for (const about of await page.locator('.in > button:visible').all()) {
      await about.click();
      const tip = (await page.locator('.in-tip').boundingBox())!;
      expect(tip.x).toBeGreaterThanOrEqual(0); expect(tip.x + tip.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      await page.keyboard.press('Escape');
      await expect(page.locator('.in-tip')).toHaveCount(0);
    }
  };
  await expect(page.locator('.in > button').first()).toBeVisible();
  await tips(); await fits();
  const me = asPhoto('a photo with quite a long name, as phones like to give them.jpg', await facePhoto(page));
  await page.locator('main input[type=file]').first().setInputFiles([me, me, me]);
  await expect(page.locator('.sc-card.is-ready')).toHaveCount(3);
  await tips(); await fits();
});

test('navigation moves between tools', async ({ page }) => {
  await page.goto('/');
  // Sharing is only there where it is switched on.
  const { sharing } = await (await page.request.get('/api/config')).json();
  const tools = ['Convert', ...(sharing ? ['Share files'] : []), 'Compress', 'Scan a document', 'QR code', 'Video', 'Messages'];
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  const drawer = page.getByRole('dialog', { name: 'Menu' });
  const open = page.getByRole('button', { name: 'Open menu' });
  // On phones and tablets the menu waits behind a button at the top. Nothing stands over the page at the bottom.
  const small = page.viewportSize()!.width <= 1024;
  await expect(page.getByRole('heading', { name: 'Convert Any File' })).toBeVisible();
  await expect(open).toBeVisible({ visible: small });
  await expect(nav).toBeVisible({ visible: !small });
  if (small) {
    expect(await page.evaluate(() => [...document.querySelectorAll('header *, nav')].filter((e) => getComputedStyle(e).position === 'fixed' && e.getClientRects().length).map((e) => e.className))).toEqual([]);
    await open.click();
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Close menu' })).toBeVisible();
    await expect(drawer.getByRole('link', { name: /^(Pricing|About|Docs)$/ })).toHaveCount(0); // those are in the footer
  }
  await expect(nav.getByRole('link')).toHaveText(tools);
  expect(await nav.locator('a > span').evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent))).toEqual([]); // no name is cut off
  if (small) {
    // It closes with the button, with Escape, and with a tap beside it.
    await drawer.getByRole('button', { name: 'Close menu' }).click(); await expect(drawer).toBeHidden();
    await open.click(); await page.keyboard.press('Escape'); await expect(drawer).toBeHidden();
    await open.click(); await expect(drawer).toBeVisible(); await page.mouse.click(page.viewportSize()!.width - 8, 300); await expect(drawer).toBeHidden();
  }
  await openTool(page, 'Video');
  await expect(page).toHaveURL('/video-downloader');
  await expect(drawer).toBeHidden();
  await openTool(page, 'Messages');
  await expect(page.getByRole('heading', { name: 'Messages', level: 1 })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Video Studio' })).toBeVisible();
});

test('the sidebar can show only its icons, and remembers that', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  const names = page.getByRole('button', { name: 'Show names' });
  const icons = page.getByRole('button', { name: 'Show only icons' });
  const qr = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'QR code' }); // the name stays for a screen reader
  const look = () => page.evaluate(() => {
    const [side, bar, title] = ['.ws-shell-header', '.ws-topbar', 'h1'].map((s) => document.querySelector(s)?.getBoundingClientRect());
    if (!side || !bar || !title) return 'not drawn yet'; // the page itself arrives after the menu
    return { side: Math.round(side.width), bar: Math.round(bar.left), clear: title.left > side.right, fits: document.documentElement.scrollWidth <= innerWidth, shown: getComputedStyle(document.querySelector('.ws-top a[href="/qr-code"] > span')!).opacity };
  });
  const wide = { side: 224, bar: 224, clear: true, fits: true, shown: '1' };
  const slim = { side: 76, bar: 76, clear: true, fits: true, shown: '0' };
  await expect.poll(look).toEqual(wide);
  await icons.click();
  await expect(names).toBeVisible();
  await expect.poll(look).toEqual(slim);
  await qr.hover(); await expect.poll(look).toEqual({ ...slim, shown: '1' }); // pointing at an icon says its name
  await qr.click(); await expect(page).toHaveURL('/qr-code');
  await page.reload(); await page.mouse.move(700, 600);
  await expect.poll(look).toEqual(slim);
  // A phone has the whole menu all the same.
  await page.setViewportSize({ width: 390, height: 780 });
  const menu = await openMenu(page);
  await expect(menu.getByText('QR code')).toBeVisible();
  expect(await menu.locator('a > span').evaluateAll((all) => all.every((e) => getComputedStyle(e).opacity === '1' && e.getBoundingClientRect().width > 20))).toBe(true);
  await page.setViewportSize({ width: 1280, height: 720 }); // the window grows: the sidebar takes over
  await expect(page.getByRole('dialog', { name: 'Menu' })).toBeHidden();
  await names.click();
  await expect.poll(look).toEqual(wide);
});

test('the menu has only what the site offers, with and without sharing', async ({ page }) => {
  const { sharing: rules } = await (await page.request.get('/api/config')).json(); expect(rules.on).toBe(true);
  for (const sharing of [undefined, rules]) {
    await page.route('**/api/config', async (route) => { const now = await (await route.fetch()).json(); await route.fulfill({ json: { ...now, sharing } }); });
    await page.goto('/');
    await expect((await openMenu(page)).getByRole('link').nth(1)).toHaveText(sharing ? 'Share files' : 'Compress');
    await expect(page.locator('body')).not.toContainText(/passport/i);
    await page.unrouteAll({ behavior: 'wait' });
  }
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
  await page.locator('.ws-pick select').selectOption('jpg');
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
  await page.locator('.ws-pick select').selectOption('jpg');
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

test('the live site and a copy on this machine are green, and only the test site is blue', async ({ page }) => {
  const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
  const testSite = /staging/.test(process.env.E2E_BASE_URL ?? '');
  for (const path of ['/', '/messages', '/signin']) {
    await page.goto(path);
    await expect(page.locator('.ws-brand .ws-logo').first(), path).toBeVisible(); // the logo is the same green everywhere
    await expect.poll(accent, { message: path }).toBe(testSite ? '77, 141, 255' : '52, 199, 123');
  }
  // The mark that a build for the test site gets, and none at all, as on the live site. In both themes.
  for (const [theme, green, blue] of [['dark', '52, 199, 123', '77, 141, 255'], ['light', '1, 142, 65', '37, 99, 235']]) {
    for (const [copy, colour] of [['', green], ['local', green], ['staging', blue]]) {
      await page.evaluate(([t, c]) => { const d = document.documentElement.dataset; if (t === 'light') d.theme = t; else delete d.theme; if (c) d.copy = c; else delete d.copy; }, [theme, copy]);
      expect(await accent(), `${theme} ${copy || 'live'}`).toBe(colour);
    }
  }
});

test('the cream theme is remembered, and is there before the page is drawn', async ({ page }) => {
  await page.addInitScript(() => {
    new MutationObserver((_, me) => { if (document.body) { me.disconnect(); Object.assign(window, { first: document.documentElement.dataset.theme ?? 'dark' }); } }).observe(document, { childList: true, subtree: true });
  });
  const look = () => page.evaluate(() => ({ first: (window as unknown as { first: string }).first, page: getComputedStyle(document.body).backgroundColor, words: getComputedStyle(document.body).color }));
  const dark = { first: 'dark', page: 'rgb(5, 5, 6)', words: 'rgb(244, 244, 245)' };
  const cream = { first: 'light', page: 'rgb(253, 250, 241)', words: 'rgb(31, 28, 21)' };
  await page.goto('/about');
  expect(await look()).toEqual(dark);
  await page.getByRole('button', { name: 'Light theme' }).click();
  await expect(page.getByRole('button', { name: 'Dark theme' })).toBeVisible();
  await expect.poll(look).toEqual({ ...cream, first: 'dark' });
  await page.goto('/signin'); // also where there is no switch
  expect(await look()).toEqual(cream);
  await page.goto('/about');
  await page.getByRole('button', { name: 'Dark theme' }).click();
  await expect.poll(look).toEqual({ ...dark, first: 'light' });
  await page.reload();
  expect(await look()).toEqual(dark);
});

test('the top bar lines up with the sidebar and stays; the footer rests at the bottom', async ({ page }) => {
  for (const path of ['/about', '/', '/messages', '/pricing']) {
    await page.goto(path);
    const bar = page.getByRole('navigation', { name: 'Site navigation and account' });
    await expect(bar.getByRole('link', { name: 'Pricing' })).toBeVisible({ visible: page.viewportSize()!.width > 640 }); // on a phone it is in the footer
    await expect(page.locator('h1').first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => {
      scrollTo(0, document.documentElement.scrollHeight);
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const side = innerWidth > 1024;
      const [bar, frame, foot] = ['.ws-topbar', '.ws-shell-header', '.ws-foot'].map(box);
      return {
        lined: Math.abs(side ? bar.left - frame.right : bar.bottom - frame.bottom) < 1,
        stays: Math.abs(bar.top) < 1,
        bottom: Math.abs(foot.bottom - innerHeight) < 1.5,
        fits: document.documentElement.scrollWidth <= innerWidth,
      };
    }), path).toEqual({ lined: true, stays: true, bottom: true, fits: true });
  }
  await page.locator('.ws-foot').getByRole('link', { name: 'About' }).click();
  await expect(page).toHaveURL(/\/about$/);
});

test.describe('right after a release', () => {
  // A missing file is answered with the home page. Only a built copy has these files.
  test.skip(!process.env.E2E_BASE_URL || /localhost|127\.0\.0\.1/.test(process.env.E2E_BASE_URL), 'needs a built copy');
  test.use({ allow: [[/text\/html|MIME type|dynamically imported/], { scope: 'test' }] });
  const gone = { status: 200, contentType: 'text/html', body: '<!doctype html><title>Home</title>' };

  test('a page whose file is gone loads the new site by itself', async ({ page }) => {
    let asked = 0;
    await page.route(/\/assets\/ScanPage-.*\.js/, (r) => { asked += 1; return asked === 1 ? r.fulfill(gone) : r.continue(); });
    await page.goto('/');
    await openTool(page, 'Scan');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Scan');
    expect(asked).toBe(2);
  });

  test('a page that stays away says so, and a converter says the site was updated', async ({ page }) => {
    await page.route(/\/assets\/(ScanPage|readBook|csv)-.*\.js/, (r) => r.fulfill(gone));
    await page.goto('/scan');
    await expect(page.getByRole('alert')).toContainText('can’t be loaded right now');
    await page.goto('/');
    await page.locator('main input[type=file]').first().setInputFiles({ name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') });
    await page.locator('.ws-pick select').selectOption('pdf');
    await page.locator('.ws-go').click();
    await expect(page.locator('.ws-err')).toHaveText('The site was just updated. Reload the page and try again.');
  });

  test('a wrong answer is never kept by the browser', async ({ request }) => {
    for (const path of ['/assets/not-there-12345678.js', '/']) expect((await request.get(path)).headers()['cache-control'], path).toMatch(/max-age=0|no-store|no-cache/);
  });
});
