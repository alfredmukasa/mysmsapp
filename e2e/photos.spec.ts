/**
 * Passport photos and scanned documents, used the way a person would. Every finished file is opened and measured.
 * The faces and pages are drawn, so nobody's photo is in here. The shared `test` also fails on any error or call to another host.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import type { Page } from '@playwright/test';
import { frameFor, layout, sizeFor } from '../src/workspace/passport/frame';
import { RULES, headShare, shapeOf } from '../src/workspace/passport/rules';
import { expect, test } from './helpers';
import { asPdf, asPhoto, choose, colours, facePhoto, insides, openPdf, pagePhoto, photo, pictureInfo, save, zipNames, type Input } from './made';

const files = (page: Page) => page.locator('main input[type=file]').first();
const results = (page: Page) => page.locator('.ph-made .ws-result');
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
/** The finished photo, sheet or rules. It is only there when the file is ready. */
const made = (page: Page) => page.locator('a.ph-save');
const checks = (page: Page) => page.getByRole('list', { name: 'Checks' });
/** Fails if the page ever sends something away. */
const nothingLeaves = (page: Page) => page.on('request', (r) => { if (r.method() !== 'GET') throw new Error(`something was sent to ${r.url()}`); });

async function openFor(page: Page, country: string, what: string, picture?: Input) {
  nothingLeaves(page);
  if (!page.url().endsWith('/passport-photo')) await page.goto('/passport-photo');
  await page.getByRole('combobox', { name: 'Country' }).selectOption(country);
  const list = page.getByRole('combobox', { name: 'What for' });
  if (await list.isEnabled()) await list.selectOption({ label: what }); // the only one is chosen already
  await expect(list.locator('option:checked')).toHaveText(what);
  if (picture) await files(page).setInputFiles(picture);
}
/** Where the head starts and ends in a finished photo, as shares of its height. The skin is brown and the scarf below the chin is green. */
async function headOf(page: Page, data: Buffer) {
  const steps = 800;
  const column = await colours(page, data, Array.from({ length: steps }, (_, i) => [0.5, i / (steps - 1)]));
  const top = column.findIndex(([r, , b]) => r - b > 50);
  const chin = column.findIndex(([r, g], i) => i > top && g - r > 25);
  return { top: top / steps, chin: chin / steps, share: (chin - top) / steps };
}

test.describe('the rules of each country', () => {
  test('every rule says where it comes from, and does not contradict itself', () => {
    expect(new Set(RULES.map((r) => r.id)).size).toBe(RULES.length);
    for (const r of RULES) {
      expect(new URL(r.url).protocol, r.id).toMatch(/^https?:$/);
      if (r.way === 'office') { expect(r.notes?.length, r.id).toBeGreaterThan(0); continue; }
      expect(r.back.length, r.id).toBeGreaterThan(3);
      expect(shapeOf(r), r.id).toBeGreaterThan(0.6); expect(shapeOf(r), r.id).toBeLessThanOrEqual(1);
      const [low, high] = headShare(r);
      expect(low, r.id).toBeLessThan(high); expect(high, r.id).toBeLessThan(0.9); expect(low, r.id).toBeGreaterThan(0.4);
      if (r.px?.max) for (const i of [0, 1]) expect(r.px.min[i], r.id).toBeLessThanOrEqual(r.px.max[i]);
      if (r.kb) expect(r.kb[0], r.id).toBeLessThan(r.kb[1]);
      if (r.way === 'whole') expect(r.px && r.kb, r.id).toBeTruthy();
    }
  });
  test('a good photo gives the right frame, head and pixels for every country', () => {
    const large = { width: 6000, height: 8000 }; const head = { x: 3000, top: 2200, chin: 4600 };
    for (const r of RULES.filter((one) => one.way === 'make')) {
      const { frame, room } = frameFor(r, head, large);
      expect(room, r.id).toBe('');
      const to = sizeFor(r, frame);
      expect(to.short, r.id).toBe('');
      expect(Math.abs(frame.width / frame.height - shapeOf(r)), r.id).toBeLessThan(0.002);
      expect(Math.abs(to.width / to.height - shapeOf(r)), r.id).toBeLessThan(0.006);
      const share = (head.chin - head.top) / frame.height; const [low, high] = headShare(r);
      expect(share, r.id).toBeGreaterThanOrEqual(low); expect(share, r.id).toBeLessThanOrEqual(high);
      if (r.px) { expect(to.width, r.id).toBeGreaterThanOrEqual(r.px.min[0]); expect(to.height, r.id).toBeGreaterThanOrEqual(r.px.min[1]); }
      if (r.px?.max) { expect(to.width, r.id).toBeLessThanOrEqual(r.px.max[0]); expect(to.height, r.id).toBeLessThanOrEqual(r.px.max[1]); }
    }
  });
  test('photos on a sheet stay on the paper and never overlap', () => {
    for (const r of RULES.filter((one) => one.mm)) for (const paper of ['4x6', 'a4', 'letter'] as const) {
      const [w, h] = r.mm!; const { spots, width, height, most } = layout(paper, [w, h]);
      expect(spots.length, `${r.id} ${paper}`).toBeGreaterThan(0); expect(spots.length).toBe(most);
      for (const [i, a] of spots.entries()) {
        expect(a.x >= 0 && a.y >= 0 && a.x + w <= width && a.y + h <= height, `${r.id} ${paper}`).toBe(true);
        for (const b of spots.slice(i + 1)) expect(Math.abs(a.x - b.x) >= w || Math.abs(a.y - b.y) >= h, `${r.id} ${paper}`).toBe(true);
      }
    }
  });
});

test.describe('passport photos', () => {
  test('the face is found and the photo is cut by itself, alone or on a sheet to print', async ({ page }) => {
    await page.goto('/passport-photo');
    await openFor(page, 'Canada', 'Visitor visa', asPhoto('me.jpg', await facePhoto(page)));
    const one = await save(page, made(page)); // nothing else has to be pressed
    expect(one.name).toBe('me-canada-visitor-visa.jpg');
    expect(pictureInfo(one.data)).toEqual({ width: 827, height: 1063, dpi: 600 });
    const { share, top } = await headOf(page, one.data);
    expect(share * 45).toBeGreaterThan(31); expect(share * 45).toBeLessThan(36);
    expect(top).toBeGreaterThan(0.03);
    await expect(checks(page).locator('.is-fine')).toHaveText(['Size', 'Background', 'Light', 'Sharp', 'Straight']);
    await expect(checks(page).locator('.is-check')).toHaveCount(0);

    await choose(page, '4 × 6');
    await expect(page.getByRole('img', { name: 'Your sheet with 6 photos' })).toBeVisible();
    const sheet = await save(page, made(page));
    expect(sheet.name).toBe('me-4x6-sheet.jpg');
    expect(pictureInfo(sheet.data)).toEqual({ width: 1200, height: 1800, dpi: 300 });
    // The six middles are skin, and the line is 50 mm: 591 pixels at 300 for each inch.
    const plan = layout('4x6', [35, 45]);
    const skin = await colours(page, sheet.data, plan.spots.map(({ x, y }) => [(x + 17.5) / plan.width, (y + 22.5) / plan.height] as [number, number]));
    for (const [r, , b] of skin) expect(r - b).toBeGreaterThan(50);
    const line = await colours(page, sheet.data, Array.from({ length: 1800 }, (_, y) => [plan.ruler!.x / plan.width, y / 1799]));
    expect(Math.abs(line.filter(([r]) => r < 200).length - 591)).toBeLessThanOrEqual(4);

    await choose(page, 'A4');
    await page.getByLabel('Photos on it, up to 28').fill('5');
    await expect(page.getByRole('img', { name: 'Your sheet with 5 photos' })).toBeVisible();
    const a4 = await save(page, made(page));
    expect(a4.name).toBe('me-a4-sheet.pdf');
    const [paper] = await openPdf(a4.data); // on its side, where more of them fit
    expect(paper).toMatchObject({ width: 842, height: 595 }); expect(paper.text).toContain('This line is 50 mm');
    const placed = [...(await insides(a4.data)).matchAll(/([\d.]+) 0 0 ([\d.]+) 0 0 cm/g)].map((m) => [Number(m[1]), Number(m[2])]).filter(([w]) => w > 50);
    expect(placed).toHaveLength(5);
    for (const [w, h] of placed) { expect((w / 72) * 25.4).toBeCloseTo(35, 1); expect((h / 72) * 25.4).toBeCloseTo(45, 1); }
  });

  test('pixels and file sizes are what each country asks for', async ({ page }) => {
    await page.goto('/passport-photo');
    const me = asPhoto('me.jpg', await facePhoto(page));
    for (const [country, what, size, [low, high], [least, most]] of [
      ['South Korea', 'Passport', { width: 413, height: 531 }, [0, 500], [32 / 45, 36 / 45]],
      ['United States', 'Green card lottery', { width: 600, height: 600 }, [0, 240], [0.5, 0.69]],
      ['Saudi Arabia', 'e-Visa', { width: 200, height: 200 }, [5, 100], [0.5, 0.69]],
      ['Canada', 'Work permit online (IEC)', null, [60, 240], [31 / 45, 36 / 45]],
    ] as const) {
      await openFor(page, country, what, me);
      const { data } = await save(page, made(page));
      if (size) expect(pictureInfo(data), country).toMatchObject(size); else expect(pictureInfo(data).width).toBeGreaterThanOrEqual(420);
      expect(data.length / 1024, country).toBeGreaterThanOrEqual(low); expect(data.length / 1024, country).toBeLessThanOrEqual(high);
      const { share } = await headOf(page, data);
      expect(share, country).toBeGreaterThan(least - 0.005); expect(share, country).toBeLessThan(most + 0.005);
    }
  });

  test('a photo without a face is not used, and Clear starts again', async ({ page }) => {
    await page.goto('/passport-photo');
    await openFor(page, 'Canada', 'Visitor visa', asPhoto('wall.jpg', await photo(page, 900, 1200, 'just a wall')));
    await expect(page.getByRole('alert')).toContainText('No face found');
    await expect(made(page)).toHaveCount(0);
    // A drawing or a statue can still be cut by hand.
    await button(page, 'Set by hand').click();
    await expect(page.getByRole('slider', { name: 'Chin' })).toBeVisible();
    await expect(button(page, 'Clear')).toHaveCount(1);
    await button(page, 'Clear').click();
    await expect(page.getByRole('heading', { name: 'Add your photo' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Country' }).locator('option:checked')).toHaveText('Choose…');
    // It is really gone, not only out of sight.
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'QR code' }).click();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Add your photo' })).toBeVisible();
  });

  test('a photo on its side is put upright, and someone else in it is noticed', async ({ page }) => {
    await page.goto('/passport-photo');
    await openFor(page, 'Canada', 'Visitor visa', asPhoto('side.jpg', await facePhoto(page, { side: true })));
    const { data } = await save(page, made(page));
    expect(pictureInfo(data)).toMatchObject({ width: 827, height: 1063 });
    const { share } = await headOf(page, data);
    expect(share * 45).toBeGreaterThan(31); expect(share * 45).toBeLessThan(36);
    await expect(checks(page)).not.toContainText('Someone else');
    await files(page).setInputFiles(asPhoto('two.jpg', await facePhoto(page, { x: 1250, friend: { x: 2100, top: 1000, chin: 1900 } })));
    await expect(checks(page)).toContainText('Someone else is in the photo.');
  });

  test('where a photographer or the office must take it, the page says so', async ({ page }) => {
    await openFor(page, 'France', 'Passport or ID card');
    await expect(page.getByRole('heading', { name: /^Go to a photographer/ })).toBeVisible();
    await expect(files(page)).toHaveCount(0); // they give a size on paper only, and a file cannot be checked against that
    const rules = await save(page, made(page));
    expect(rules.name).toBe('france-passport-or-id-card-rules.pdf');
    expect((await openPdf(rules.data))[0].text).toMatch(/35 × 45 mm.*32–36 mm.*White is not allowed.*service-public\.gouv\.fr/);
    for (const [country, what] of [['Brazil', 'Passport, age 5 and over'], ['Nepal', 'Passport, age 5 and over'], ['Uganda', 'Passport']]) {
      await openFor(page, country, what);
      await expect(page.getByRole('heading', { name: 'No photo needed' })).toBeVisible();
      await expect(page.locator('.ph-save')).toHaveCount(0);
    }
    // A studio's file can be checked, and is left alone.
    await openFor(page, 'Canada', 'Passport renewal online', asPhoto('studio.jpg', await photo(page, 1000, 1500)));
    await expect(checks(page)).toContainText('Your file is 1000 × 1500 pixels.');
    await expect(made(page)).toContainText('Download the rules');
  });

  test('a photo that must not be cropped is handed back whole', async ({ page }) => {
    await page.goto('/passport-photo');
    const me = asPhoto('me.jpg', await photo(page, 1200, 1600));
    await openFor(page, 'United Kingdom', 'Passport online', me);
    const { data } = await save(page, made(page));
    expect(data.equals(me.buffer)).toBe(true);
    await files(page).setInputFiles(asPhoto('tiny.jpg', await photo(page, 400, 500)));
    await expect(page.getByRole('alert')).toContainText('at least 600 × 750');
    await expect(made(page)).toHaveCount(0);
  });

  test('a photo that cannot work says why, and what to do', async ({ page }) => {
    await page.goto('/passport-photo');
    await openFor(page, 'Australia', 'Passport', asPhoto('close.jpg', await facePhoto(page, { top: 90, chin: 3300 })));
    await expect(page.getByRole('alert')).toContainText('Not enough room');
    await expect(made(page)).toHaveCount(0);
    await files(page).setInputFiles(asPhoto('small.jpg', await facePhoto(page, { width: 300, height: 400, x: 150, top: 90, chin: 210 })));
    await expect(page.getByRole('alert')).toContainText('Too few pixels to print well');
    await expect(made(page)).toHaveCount(0);
    await files(page).setInputFiles(asPdf('letter.pdf', new Uint8Array([37, 80, 68, 70])));
    await expect(page.getByRole('alert').first()).toContainText('letter.pdf is not a photo');
  });

  test('the light, the background and the sharpness are looked at, for every colour of skin', async ({ page }) => {
    await page.goto('/passport-photo');
    const [good, bad] = [checks(page).locator('.is-fine'), checks(page).locator('.is-check')];
    await openFor(page, 'United States', 'Visa', asPhoto('good.jpg', await facePhoto(page)));
    await expect(good).toHaveText(['Size', 'Background', 'Light', 'Sharp', 'Straight']);
    await files(page).setInputFiles(asPhoto('lamp.jpg', await facePhoto(page, { lamp: true })));
    await expect(bad).toHaveText(['One side of the face is darker.']);
    for (const [country, what, text] of [['South Korea', 'Passport', 'The background is not white.'], ['Canada', 'Visitor visa', 'The background is too dark.']]) {
      await openFor(page, country, what, asPhoto('wall.jpg', await facePhoto(page, { wall: '#5d6b80' })));
      await expect(bad, country).toHaveText([text]);
    }
    await openFor(page, 'United States', 'Visa');
    for (const [skin, soft] of [['#f0cdb4', 14], ['#a8704c', 14], ['#4a2c1c', 14], ['#f0cdb4', 0], ['#4a2c1c', 0]] as const) {
      await files(page).setInputFiles(asPhoto(`${soft}.jpg`, await facePhoto(page, { skin, soft })));
      await expect(bad, skin).toHaveText(soft ? ['The face may be blurred.'] : []);
      await expect(good.filter({ hasText: 'Light' }), skin).toHaveCount(1);
    }
  });

  test('the cut can be corrected with the arrow keys, and a size of your own works', async ({ page }) => {
    nothingLeaves(page);
    await page.goto('/passport-photo');
    await page.getByRole('combobox', { name: 'Country' }).selectOption('own');
    await files(page).setInputFiles(asPhoto('me.jpg', await facePhoto(page)));
    await expect(page.locator('.ph-view')).toContainText('Now type the size');
    await choose(page, 'pixels');
    await page.getByLabel('Width').fill('500'); await page.getByLabel('Height').fill('500'); await page.getByLabel('Largest file, in KB').fill('40');
    const first = await save(page, made(page));
    expect(pictureInfo(first.data)).toMatchObject({ width: 500, height: 500 }); expect(first.data.length).toBeLessThanOrEqual(40 * 1024);
    await button(page, 'Adjust').click();
    const chin = page.getByRole('slider', { name: 'Chin' });
    const before = Number(await chin.getAttribute('aria-valuenow'));
    for (let i = 0; i < 10; i += 1) await chin.press('ArrowDown');
    expect(Number(await chin.getAttribute('aria-valuenow'))).toBe(before + 200);
    await button(page, 'Done').click();
    const smaller = async () => (await headOf(page, (await save(page, made(page))).data)).share;
    const share = (await headOf(page, first.data)).share;
    expect(await smaller()).toBeLessThan(share - 0.03); // a longer oval makes the head smaller in the photo
    await button(page, 'Undo').click();
    expect(await smaller()).toBeCloseTo(share, 2);
    // The work is still there after a look at another page.
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'QR code' }).click();
    await page.goBack();
    await expect(made(page)).toBeVisible();
    await expect(page.getByLabel('Width')).toHaveValue('500');
  });
});

/** The pictures in a PDF, page by page. */
async function pictures(data: Buffer): Promise<Buffer[]> {
  const doc = await PDFDocument.load(data);
  return doc.getPages().map((p) => {
    const all = p.node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
    return Buffer.from((all.lookup(all.keys()[0]) as PDFRawStream).getContents());
  });
}
const CORNERS: Array<[number, number]> = [[0.038, 0.027], [0.962, 0.027], [0.962, 0.973], [0.038, 0.973]];
/** Red, green, blue and black, clockwise from the top left: the page is straight, the right way up, and nothing is cut off. */
async function straight(page: Page, picture: Buffer) {
  const [red, green, blue, black] = await colours(page, picture, CORNERS);
  expect(red[0] - red[1]).toBeGreaterThan(90); expect(green[1] - green[0]).toBeGreaterThan(70); expect(blue[2] - blue[0]).toBeGreaterThan(90); expect(Math.max(...black)).toBeLessThan(90);
}

test.describe('scanning a document', () => {
  test('a page seen at an angle, half in a shadow, comes out flat and white', async ({ page }) => {
    nothingLeaves(page);
    await page.goto('/scan');
    await files(page).setInputFiles(asPhoto('invoice.jpg', await pagePhoto(page, { shadow: true })));
    await expect(page.locator('.ph-say')).toContainText('Page found');
    await choose(page, 'JPG');
    await button(page, 'Scan 1 page').click();
    const { name, data } = await save(page, results(page));
    expect(name).toBe('invoice-scan.jpg');
    const { width, height } = pictureInfo(data);
    expect(height / width).toBeGreaterThan(1.38); expect(height / width).toBeLessThan(1.45); // A4 is 1.414
    await straight(page, data);
    // The edges and the shadow are gone: everything without ink is white.
    const blank = await colours(page, data, [0.004, 0.09, 0.3, 0.5, 0.7, 0.85, 0.93, 0.996].flatMap((x) => [0.004, 0.09, 0.2, 0.92, 0.996].map((y) => [x, y] as [number, number])));
    for (const spot of blank) expect(Math.min(...spot)).toBeGreaterThan(225);
    await choose(page, 'Black and white'); await choose(page, 'Letter');
    await button(page, 'Scan 1 page').click();
    const ink = pictureInfo((await save(page, results(page))).data);
    expect(ink.height / ink.width).toBeCloseTo(11 / 8.5, 2);
  });

  test('several photos become one PDF, in the order they are put', async ({ page }) => {
    nothingLeaves(page);
    await page.goto('/scan');
    await files(page).setInputFiles([asPhoto('one.jpg', await pagePhoto(page)), asPhoto('two.jpg', await facePhoto(page, { wall: '#3a3f44' })), asPhoto('three.jpg', await pagePhoto(page, { table: '#28405a' }))]);
    await expect(page.locator('.sc-card.is-ready')).toHaveCount(3);
    await button(page, 'Page 2: two.jpg').click();
    await expect(page.locator('.ph-say')).toContainText('Edges not clear');
    await button(page, 'Move page 2 earlier').click();
    await expect(page.locator('.sc-card').first()).toHaveAttribute('aria-label', /two\.jpg/);
    await choose(page, 'A4');
    await button(page, 'Scan 3 pages').click();
    const { name, data } = await save(page, results(page));
    expect(name).toBe('scan.pdf');
    expect((await openPdf(data)).map((p) => [p.width, p.height])).toEqual([[595, 842], [595, 842], [595, 842]]);
    await expect(page.locator('.ph-made')).toContainText('not clear on page 1:');
    const made = await pictures(data);
    await straight(page, made[1]); await straight(page, made[2]);
    // One picture for each page, for people who need them apart.
    await button(page, 'Remove page 1').click();
    await expect(page.locator('.sc-card')).toHaveCount(2);
    await choose(page, 'JPG');
    await button(page, 'Scan 2 pages').click();
    await expect(results(page)).toHaveText([/scans\.zip/, /scan-01\.jpg/, /scan-02\.jpg/]);
    expect(await zipNames((await save(page, results(page).first())).data)).toEqual(['scan-01.jpg', 'scan-02.jpg']);
    // Still there after a look at another page.
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'QR code' }).click();
    await page.goBack();
    await expect(page.locator('.sc-card.is-ready')).toHaveCount(2);
  });

  test('the dots can be moved, and the page can be turned', async ({ page }) => {
    nothingLeaves(page);
    await page.goto('/scan');
    await files(page).setInputFiles(asPhoto('page.jpg', await pagePhoto(page)));
    await expect(page.locator('.ph-say')).toContainText('Page found');
    const dot = page.getByRole('button', { name: /^Top left corner/ });
    const from = await dot.boundingBox();
    await dot.press('Shift+ArrowLeft');
    expect((await dot.boundingBox())!.x).toBeLessThan(from!.x - 5);
    await button(page, 'Find the page').click();
    expect((await dot.boundingBox())!.x).toBeCloseTo(from!.x, 0);
    // With a mouse: far inside, so the red corner is cut away.
    const now = (await dot.boundingBox())!;
    await page.mouse.move(now.x + now.width / 2, now.y + now.height / 2); await page.mouse.down();
    await page.mouse.move(now.x + 40, now.y + 60, { steps: 5 }); await page.mouse.up();
    await expect(page.locator('.ph-say')).toContainText('Set by hand');
    await choose(page, 'JPG');
    await button(page, 'Scan 1 page').click();
    const [corner] = await colours(page, (await save(page, results(page))).data, CORNERS);
    expect(corner[0] - corner[1]).toBeLessThan(40);
    await button(page, 'Turn right').click();
    await expect(page.locator('.ph-say')).toContainText('Page found');
    await button(page, 'Scan 1 page').click();
    const turned = await save(page, results(page));
    const [a, b] = await colours(page, turned.data, [[0.973, 0.038], [0.973, 0.962]]); // red is now at the top right, green below it
    expect(a[0] - a[1]).toBeGreaterThan(90); expect(b[1] - b[0]).toBeGreaterThan(70);
    expect(pictureInfo(turned.data).width).toBeGreaterThan(pictureInfo(turned.data).height);
  });

  test('iPhone photos open, and other files are refused in plain words', async ({ page }) => {
    nothingLeaves(page);
    await page.goto('/scan');
    const sample = (name: string) => path.join(import.meta.dirname, 'fixtures', name);
    await files(page).setInputFiles([
      { name: 'iphone.heic', mimeType: 'image/heic', buffer: fs.readFileSync(sample('iphone.heic')) },
      { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a picture') },
      asPdf('letter.pdf', new Uint8Array([37, 80, 68, 70])),
    ]);
    await expect(page.locator('.sc-card.is-ready')).toHaveCount(1);
    await expect(page.locator('.sc-card')).toHaveCount(1);
    await expect(page.getByRole('alert')).toContainText('broken.jpg');
    await expect(button(page, /^Remove page/)).toHaveCount(0); // one page: Clear is enough
    await button(page, 'Clear').click();
    await expect(page.getByRole('heading', { name: /^Add your pages/ })).toBeVisible();
    await files(page).setInputFiles(asPdf('letter.pdf', new Uint8Array([37, 80, 68, 70])));
    await expect(page.getByRole('alert')).toContainText('letter.pdf is not a photo');
  });
});
