/**
 * Scanned documents, used the way a person would. Every finished file is opened and measured.
 * The faces and pages are drawn, so nobody's photo is in here. The shared `test` also fails on any error or call to another host.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import type { Page } from '@playwright/test';
import { expect, openTool, test } from './helpers';
import { asPdf, asPhoto, choose, colours, facePhoto, openPdf, pagePhoto, pictureInfo, save, zipNames } from './made';

const files = (page: Page) => page.locator('main input[type=file]').first();
const results = (page: Page) => page.locator('.ph-made .ws-result');
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
/** Fails if the page ever sends something away. */
const nothingLeaves = (page: Page) => page.on('request', (r) => { if (r.method() !== 'GET') throw new Error(`something was sent to ${r.url()}`); });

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
    await openTool(page, 'QR code');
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
