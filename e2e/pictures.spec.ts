/**
 * What Convert does with pictures, the picture editor, the preview and the QR code page, used the way
 * a person would. Then the file that was made is opened and checked. The shared `test` also fails on
 * any error or call to another host.
 */
import fs from 'node:fs';
import path from 'node:path';
import jsQR from 'jsqr';
import { FAMILIES } from '../src/workspace/catalogue';
import { expect, test } from './helpers';
import { addFiles, asPhoto, choose, go, makePdf, openPdf, photo, pictureInfo, save, zipNames } from './made';

const sample = (name: string) => path.join(import.meta.dirname, 'fixtures', name);
const SUM = '.pe-sum';

test.describe('the picture editor', () => {
  test('a picture is resized to a ready size, a print size and a percent', async ({ page }) => {
    await page.goto('/');
    await addFiles(page, asPhoto('beach.jpg', await photo(page, 1600, 1000)), 'resize');
    await expect(page.locator('.tl-crop canvas')).toBeVisible();
    await page.locator('.ws-go').first().click();
    await expect(page.locator('.ws-file')).toContainText('Type a width or a height first');
    await page.getByLabel('Ready sizes').selectOption('square');
    await expect(page.locator(SUM)).toContainText('1080 × 1080');
    await go(page, 'Resize');
    expect(pictureInfo((await save(page)).data)).toMatchObject({ width: 1080, height: 1080 });
    await expect(page.locator('.ws-file')).toContainText('may look soft'); // 1000 became 1080
    await choose(page, 'Print size');
    await expect(page.locator('.ws-result')).toHaveCount(0); // the old file no longer matches the settings
    await page.getByRole('combobox', { name: 'Paper' }).selectOption('4x6');
    await go(page, 'Resize');
    expect(pictureInfo((await save(page)).data)).toEqual({ width: 1800, height: 1200, dpi: 300 });
    await page.getByRole('combobox', { name: 'Paper' }).selectOption('own');
    await expect(page.locator(SUM)).toContainText('Type the width and the height of the print');
    await page.getByLabel('Print width').fill('3.5'); await page.getByLabel('Print height').fill('4.5');
    await go(page, 'Resize');
    expect(pictureInfo((await save(page)).data)).toEqual({ width: 413, height: 531, dpi: 300 }); // 3.5 × 4.5 cm
    await choose(page, 'Percent');
    await expect(page.locator(SUM)).toContainText('800 × 500');
    await go(page, 'Resize');
    const half = await save(page);
    expect(half.name).toBe('beach-resized.jpg');
    expect(pictureInfo(half.data)).toMatchObject({ width: 800, height: 500 });
  });

  test('a new shape can trim, fit, add edges or stretch, and need not grow the picture', async ({ page }) => {
    await page.goto('/');
    await addFiles(page, asPhoto('beach.jpg', await photo(page, 600, 300)), 'resize');
    await page.getByLabel('Width').fill('400'); await page.getByLabel('Height').fill('400');
    await choose(page, 'Fit inside');
    await expect(page.locator(SUM)).toContainText('400 × 200');
    for (const way of ['Stretch', 'Trim edges', 'Add edges']) { await choose(page, way); await expect(page.locator(SUM)).toContainText('400 × 400'); }
    await page.getByLabel('Colour of the edges').fill('#ff0000');
    await page.getByText('File type and size').click();
    await page.getByLabel('Save as').selectOption('image/png');
    await go(page, 'Resize');
    const made = await save(page);
    expect(made.name).toBe('beach-resized.png');
    // The top is the colour that was picked, and the middle is still the picture.
    const [top, middle] = await page.evaluate(async (b64) => {
      const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
      const g = Object.assign(document.createElement('canvas'), { width: 400, height: 400 }).getContext('2d')!; g.drawImage(bmp, 0, 0);
      return [[200, 40], [200, 200]].map(([x, y]) => Array.from(g.getImageData(x, y, 1, 1).data.slice(0, 3)).join());
    }, made.data.toString('base64'));
    expect(top).toBe('255,0,0'); expect(middle).not.toBe('255,0,0');
    await page.getByLabel('Width').fill('1200'); await page.getByLabel('Height').fill('');
    await expect(page.locator(SUM)).toContainText('1200 × 600');
    await page.getByLabel('Never make it larger than it is').check();
    await expect(page.locator('.pe-sum b')).toHaveText('600 × 300');
  });

  test('a picture is cropped by dragging, by keyboard and by typing', async ({ page }) => {
    await page.goto('/');
    await addFiles(page, asPhoto('beach.jpg', await photo(page, 1200, 800)), 'crop');
    await expect(page.locator('.tl-box')).toBeVisible();
    await page.locator('.ws-go').first().click(); // nothing is cut off before someone chose what
    await expect(page.locator('.ws-file')).toContainText('Choose the part to keep first');
    await choose(page, 'Square');
    const [w, h, x] = ['Width', 'Height', 'From the left'].map((l) => page.getByLabel(l));
    await expect(w).toHaveValue('800'); await expect(h).toHaveValue('800'); await expect(x).toHaveValue('200');
    await page.locator('.tl-box').scrollIntoViewIfNeeded();
    const corner = (await page.locator('.tl-box .is-se').boundingBox())!;
    await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
    await page.mouse.down();
    await page.mouse.move(corner.x - 90, corner.y - 90, { steps: 5 });
    await page.mouse.up();
    const side = Number(await w.inputValue());
    expect(side).toBeLessThan(780);
    await expect(h).toHaveValue(String(side)); // still a square
    await page.locator('.tl-box').focus();
    await page.keyboard.press('ArrowRight');
    await expect(x).toHaveValue('212');
    await choose(page, 'Any');
    for (const [box, v] of [[x, '100'], [w, '300'], [h, '150']] as const) await box.fill(v);
    await go(page, 'Crop');
    const { name, data } = await save(page);
    expect(name).toBe('beach-cropped.jpg');
    expect(pictureInfo(data)).toMatchObject({ width: 300, height: 150 });
  });

  test('turning, cropping and resizing are saved together, and can be undone', async ({ page }) => {
    await page.goto('/');
    // Red on the left, blue on the right.
    const buffer = Buffer.from(await page.evaluate(() => { const c = Object.assign(document.createElement('canvas'), { width: 800, height: 400 }); const g = c.getContext('2d')!; g.fillStyle = '#f00'; g.fillRect(0, 0, 400, 400); g.fillStyle = '#00f'; g.fillRect(400, 0, 400, 400); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
    await addFiles(page, { name: 'flag.png', mimeType: 'image/png', buffer }, 'crop');
    for (const [l, v] of [['From the left', '0'], ['Width', '300'], ['Height', '200']]) await page.getByLabel(l).fill(v); // part of the red half
    await page.getByRole('tab', { name: 'Rotate' }).click();
    await expect(page.locator('.ws-pick select')).toHaveValue('rotate'); // the list and the editor agree
    await page.getByRole('button', { name: 'Turn right' }).click();
    await page.getByRole('button', { name: 'Mirror' }).click();
    await expect(page.locator(SUM)).toContainText('200 × 300');
    await page.locator('.ws-pick select').selectOption('resize');
    await page.getByLabel('Width').fill('100');
    await expect(page.locator(SUM)).toContainText('100 × 150');
    await expect(page.locator('.pe-tabs i')).toHaveCount(3);
    await go(page, 'Resize');
    const { name, data } = await save(page);
    expect(name).toBe('flag-edited.png');
    expect(pictureInfo(data)).toMatchObject({ width: 100, height: 150 });
    const colours = await page.evaluate(async (b64) => {
      const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
      const g = Object.assign(document.createElement('canvas'), { width: 100, height: 150 }).getContext('2d')!; g.drawImage(bmp, 0, 0);
      return [[5, 5], [95, 5], [5, 145], [95, 145]].map(([x, y]) => Array.from(g.getImageData(x, y, 1, 1).data.slice(0, 3)).join());
    }, data.toString('base64'));
    expect(new Set(colours)).toEqual(new Set(['255,0,0'])); // the part that was chosen went along
    // Looking at another tab keeps the finished file. Undoing does not.
    await page.getByRole('tab', { name: 'Crop' }).click();
    await expect(page.locator('.ws-result')).toHaveCount(1);
    await page.getByRole('button', { name: 'Undo all' }).click();
    await expect(page.locator('.ws-result')).toHaveCount(0);
    await expect(page.locator('.pe-sum b')).toHaveText('800 × 400');
  });

  test('a slightly crooked photo is straightened without empty corners', async ({ page }) => {
    await page.goto('/');
    const buffer = Buffer.from(await page.evaluate(() => { const c = Object.assign(document.createElement('canvas'), { width: 400, height: 300 }); const g = c.getContext('2d')!; g.fillStyle = '#0a0'; g.fillRect(0, 0, 400, 300); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
    await addFiles(page, { name: 'lawn.png', mimeType: 'image/png', buffer }, 'rotate');
    await page.getByLabel('Straighten').fill('7');
    await go(page, 'Rotate');
    const { data } = await save(page);
    expect(pictureInfo(data)).toMatchObject({ width: 400, height: 300 });
    const lowest = await page.evaluate(async (b64) => {
      const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
      const g = Object.assign(document.createElement('canvas'), { width: 400, height: 300 }).getContext('2d')!; g.drawImage(bmp, 0, 0);
      return Math.min(...[[0, 0], [399, 0], [0, 299], [399, 299]].map(([x, y]) => g.getImageData(x, y, 1, 1).data[3]));
    }, data.toString('base64'));
    expect(lowest).toBe(255);
  });

  test('one button gives every picture the same settings, each cut around its own middle', async ({ page }) => {
    await page.goto('/');
    await addFiles(page, [asPhoto('wide.jpg', await photo(page, 900, 300)), asPhoto('tall.jpg', await photo(page, 300, 600))], 'crop');
    await expect(page.getByRole('button', { name: /Use for all/ })).toHaveCount(0); // nothing to share yet
    await choose(page, 'Square');
    await page.getByRole('tab', { name: 'Resize' }).click();
    await page.getByLabel('Width').fill('120');
    await page.getByRole('button', { name: 'Use for all 2 pictures' }).click();
    await expect(page.locator('.ws-pick select').nth(1)).toHaveValue('resize');
    await page.getByRole('button', { name: 'Resize 2 files' }).click();
    await expect(page.locator('.ws-file .ws-mark[data-status=done]')).toHaveCount(2);
    for (const i of [0, 1]) expect(pictureInfo((await save(page, page.locator('.ws-file .ws-result').nth(i))).data)).toMatchObject({ width: 120, height: 120 });
    // Opening the other picture leaves the page where it is, so a click lands where it was aimed.
    await page.setViewportSize({ width: 1280, height: 500 });
    await page.evaluate(() => scrollTo({ top: 180, behavior: 'instant' })); // the page itself scrolls smoothly, which takes a moment
    await page.locator('.ws-file').nth(1).locator('.ws-file-name').click();
    await expect(page.locator('.tl-crop canvas')).toHaveAccessibleName('tall.jpg');
    expect(await page.evaluate(() => scrollY)).toBe(180);
    expect(await zipNames((await save(page, page.getByRole('button', { name: /^ZIP/ }))).data)).toEqual(['wide-edited.jpg', 'tall-edited.jpg']);
  });

  test('an edited photo can be kept under a file size', async ({ page }) => {
    await page.goto('/');
    await addFiles(page, asPhoto('id.jpg', await photo(page, 2400, 1800)), 'resize');
    await page.getByLabel('Width').fill('1200');
    await page.getByText('File type and size').click();
    await page.getByLabel('Largest file, in KB').fill('120');
    await go(page, 'Resize');
    const { data } = await save(page);
    expect(data.length).toBeLessThanOrEqual(120 * 1024);
    expect(pictureInfo(data)).toMatchObject({ width: 1200, height: 900 }); // the size that was asked for stays
  });
});

test.describe('pictures', () => {
  test('pictures go into one PDF in the order and on the paper chosen', async ({ page }) => {
    await page.goto('/');
    await addFiles(page, [asPhoto('wide.jpg', await photo(page, 600, 300)), asPhoto('tall.jpg', await photo(page, 300, 600))]);
    await page.locator('.ws-file-name', { hasText: 'tall.jpg' }).click();
    await page.getByRole('button', { name: 'Move tall.jpg up' }).click();
    const combine = page.getByRole('button', { name: 'Combine 2 images' });
    await combine.click();
    expect((await openPdf((await save(page, page.locator('.ws-group .ws-result'))).data)).map((p) => p.height > p.width)).toEqual([true, false]);
    await page.locator('.ws-pick select').first().selectOption('pdf');
    await choose(page, 'A4');
    await expect(page.locator('.ws-group .ws-result')).toHaveCount(0); // the first PDF is not on this paper
    await combine.click();
    const pages = await openPdf((await save(page, page.locator('.ws-group .ws-result'))).data);
    expect(pages.map((p) => [p.width, p.height].sort((a, b) => a - b))).toEqual([[595, 842], [595, 842]]);
  });

  test('a photo fits under a size limit, and one that already does is left alone', async ({ page }) => {
    await page.goto('/');
    await addFiles(page, asPhoto('id.jpg', await photo(page, 2400, 1800)), 'compress');
    await choose(page, 'Under a size');
    await page.getByRole('button', { name: '100 KB' }).click();
    await go(page, 'Compress');
    const { data } = await save(page);
    expect(data.length).toBeLessThanOrEqual(100 * 1024);
    expect(data.length).toBeGreaterThan(50 * 1024); // uses the room it has
    await page.goto('/');
    const small = asPhoto('small.jpg', await photo(page, 200, 100));
    await addFiles(page, small, 'compress');
    await choose(page, 'Under a size');
    await go(page, 'Compress');
    expect((await save(page)).data.equals(small.buffer)).toBe(true);
    await expect(page.locator('.ws-file')).toContainText('Already under 200 KB');
  });

  test('an iPhone photo becomes a JPG, and a two-page scan becomes a PDF', async ({ page }) => {
    await page.goto('/');
    await addFiles(page, sample('iphone.heic'), 'jpg');
    await go(page, 'Convert');
    const jpg = await save(page);
    expect(jpg.name).toBe('iphone.jpg');
    expect(pictureInfo(jpg.data)).toMatchObject({ width: 320, height: 240 });
    await page.goto('/');
    await addFiles(page, sample('scan.tiff'), 'pdf');
    await choose(page, 'A4');
    await go(page, 'Convert');
    const pages = await openPdf((await save(page)).data);
    expect(pages.map((p) => [p.width, p.height])).toEqual([[842, 595], [842, 595]]); // A4 on its side, like the scan
  });

  test('a browser that cannot write WebP says so, and never gives a PNG the wrong name', async ({ page }) => {
    await page.addInitScript(() => { // what Safari does
      const [blob, url] = [HTMLCanvasElement.prototype.toBlob, HTMLCanvasElement.prototype.toDataURL];
      const real = (t?: string) => (t === 'image/webp' ? 'image/png' : t);
      HTMLCanvasElement.prototype.toBlob = function (done, type, q) { return blob.call(this, done, real(type), q); };
      HTMLCanvasElement.prototype.toDataURL = function (type, q) { return url.call(this, real(type), q); };
    });
    await page.goto('/');
    await addFiles(page, asPhoto('beach.jpg', await photo(page, 300, 200)), 'webp');
    await page.locator('.ws-go').first().click();
    await expect(page.locator('.ws-file')).toContainText('Choose JPG or PNG');
    await page.goto('/');
    await addFiles(page, { name: 'dot.webp', mimeType: 'image/webp', buffer: Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAgA0JaQAA3AA/vuUAAA=', 'base64') }, 'rotate');
    await page.getByRole('button', { name: 'Turn right' }).click();
    await go(page, 'Rotate');
    const { name, data } = await save(page);
    expect(name).toBe('dot-rotated.png');
    expect(pictureInfo(data)).toMatchObject({ width: 1, height: 1 });
  });

  test('a picture that cannot be opened is explained in the editor', async ({ page }) => {
    await page.goto('/');
    await addFiles(page, { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a picture') }, 'resize');
    await expect(page.locator('.pe')).toContainText(/could not|can’t|cannot|damaged/i);
  });
});

test('Convert is one clean page, and each kind of file has every job in one list', async ({ page }) => {
  await page.goto('/');
  const main = page.locator('main');
  await expect(main.getByRole('link')).toHaveText(['Sign in']); // beside the folders, and no other
  await expect(main).not.toContainText(/tools/i);
  const jobs = page.locator('.ws-pick select option:not([hidden])');
  await addFiles(page, asPhoto('beach.jpg', await photo(page, 300, 200)));
  await expect(jobs).toHaveText(['JPG', 'PNG', 'WebP', 'PDF', 'Text (OCR)', 'Compress', 'Resize', 'Crop', 'Rotate']);
  await expect(main).not.toContainText(/tools/i);
  // The button for resizing opens the editor as soon as a picture is picked.
  await page.goto('/');
  await page.getByRole('radio', { name: 'Pictures' }).check();
  const picking = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Resize a picture' }).click();
  await (await picking).setFiles(asPhoto('beach.jpg', await photo(page, 300, 200)));
  await expect(page.getByRole('tab', { name: 'Resize' })).toHaveAttribute('aria-selected', 'true');
});

test('the preview slides in, turns to a page by its number, hides, and comes back where it was', async ({ page }) => {
  const file = await makePdf('long.pdf', Array.from({ length: 12 }, (_, i) => `Chapter ${i + 1}`));
  await page.goto('/');
  await page.locator('main input[type=file]').first().setInputFiles(file);
  await page.getByRole('button', { name: 'Read page 4', exact: true }).click();
  const reader = page.getByRole('dialog');
  await expect(reader).toContainText('4 of 12');
  const seen = reader.locator('.rd-page').nth(3);
  await expect(seen).toBeInViewport();
  await expect(seen.locator('canvas')).toBeVisible();
  expect((await seen.boundingBox())!.width).toBeGreaterThan(Math.min(340, page.viewportSize()!.width * 0.85)); // a big one
  await reader.getByRole('button', { name: 'Next page' }).click();
  await expect(reader).toContainText('5 of 12');
  await reader.getByRole('button', { name: 'Hide', exact: true }).click();
  await expect(reader).toHaveCount(0);
  if (page.viewportSize()!.width > 1024) {
    await page.locator('.rd-tab').click();
    await expect(page.getByRole('dialog')).toContainText('5 of 12');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
});

test('a QR code can be scanned', async ({ page }) => {
  await page.goto('/qr-code');
  const scan = async () => {
    const got = await page.evaluate(async () => {
      const img = document.querySelector<HTMLImageElement>('.tl-code img')!; await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight }); const g = c.getContext('2d')!; g.drawImage(img, 0, 0);
      // As text: millions of separate numbers took a busy machine longer than the whole wait.
      const dots = g.getImageData(0, 0, c.width, c.height).data; let data = '';
      for (let n = 0; n < dots.length; n += 0x8000) data += String.fromCharCode(...dots.subarray(n, n + 0x8000));
      return { width: c.width, data: btoa(data) };
    });
    return { width: got.width, words: jsQR(new Uint8ClampedArray(Buffer.from(got.data, 'base64')), got.width, got.width)?.data };
  };
  await page.getByLabel('Web address').fill('example.com/menu');
  await choose(page, 'Small');
  await expect(page.locator('.tl-code img')).toBeVisible();
  await expect.poll(scan).toEqual({ width: 512, words: 'https://example.com/menu' });
  await choose(page, 'Wi-Fi');
  await page.getByLabel('Network name').fill('Café;Guest');
  await expect(page.locator('.tl-blank')).toContainText('at least 8');
  await page.getByLabel('Wi-Fi password').fill('espresso:1');
  await expect.poll(async () => (await page.locator('.tl-code img').count() ? (await scan()).words : '')).toBe('WIFI:T:WPA;S:Café\\;Guest;P:espresso\\:1;;');
  await page.getByLabel('Squares').fill('#dddddd');
  await expect(page.getByRole('alert')).toContainText('close together');
  const svg = await save(page, page.getByRole('link', { name: 'SVG for print' }));
  expect(svg.data.toString()).toContain('<svg');
});

test('an email code carries the message, and labels move into the border instead of going away', async ({ page }) => {
  await page.goto('/qr-code');
  await choose(page, 'Email');
  await expect(page.getByLabel('Subject')).toHaveCount(0);
  await page.getByLabel('Write to').fill('grace@example.com');
  const message = page.getByLabel('Message');
  await expect(message).toHaveJSProperty('tagName', 'TEXTAREA');
  // How far the middle of the label is from the top border of its box.
  const label = page.locator('.ff', { has: message }).locator('.ff-label');
  const off = async () => { const [l, b] = [(await label.boundingBox())!, (await message.boundingBox())!]; return Math.abs(l.y + l.height / 2 - b.y); };
  expect(await off()).toBeGreaterThan(15);
  await message.fill('A table for four, please.\nThank you');
  await expect.poll(off).toBeLessThan(2);
  await page.getByLabel('Subject').click();
  await expect(label).toBeVisible();
  expect(await off()).toBeLessThan(2);
  await expect(page.locator('.tl-code img')).toBeVisible();
  await expect(page.locator('.qr-sum')).toContainText('grace@example.com');
  await choose(page, 'Contact card');
  await page.getByLabel('First name').fill('Grace');
  await expect(page.locator('.ff', { has: page.getByLabel('Website') })).toContainText('https://www.example.com');
});

test('the QR page starts with one or two boxes, and the rest follows once something is typed', async ({ page }) => {
  await page.goto('/qr-code');
  const boxes = page.locator('.qr-form .ff'); const colours = page.getByText('Colours and size');
  for (const [kind, first, typed, before, after] of [
    ['Link', 'Web address', 'e', 1, 1], ['Contact card', 'First name', 'Grace', 2, 7], ['Email', 'Write to', 'g', 1, 3],
    ['Phone', 'Phone number', '+', 1, 1], ['Wi-Fi', 'Network name', 'Cafe', 1, 2], ['Text', 'Your words', 'Hi', 1, 1],
  ] as const) {
    await choose(page, kind);
    await expect(boxes).toHaveCount(before); await expect(colours).toHaveCount(0);
    await page.getByLabel(first).fill(typed);
    await expect(boxes).toHaveCount(after); await expect(colours).toBeVisible();
  }
  // What was chosen stays, and a box never goes away while someone is still in it.
  await choose(page, 'Large, for print');
  await choose(page, 'Contact card');
  await page.getByLabel('First name').fill('');
  await expect(colours).toHaveCount(0);
  await page.getByLabel('Company').fill('Lakeside');
  await page.getByLabel('Company').fill('');
  await expect(page.getByLabel('Company')).toBeFocused();
  await page.getByLabel('Company').fill('Lakeside');
  await expect(page.getByRole('radio', { name: 'Large, for print' })).toBeChecked();
  await expect(page.locator('.qr-sum')).toHaveText('Saves Lakeside as a contact');
});

test('everything the part under the box promises is taken, and opens with the right job chosen', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  const guide = page.locator('.fg'); const kinds = guide.getByRole('radio'); const names: string[] = [];
  const server = fs.readFileSync('backend/convert.js', 'utf8');
  const on = (set: string) => new RegExp(`const ${set} = new Set\\(\\[(.*?)\\]`).exec(server)![1].match(/[a-z0-9]+/g)!;
  const known = new Set([...['OFFICE', 'RAW', 'VECTOR', 'RASTER'].flatMap(on), 'jfif', 'svg', 'xltx', 'tsv', 'eml', 'msg']); // the last ones are for the device alone
  for (const n of Array(await kinds.count()).keys()) {
    await kinds.nth(n).check();
    names.push(...await guide.locator('.fg-names li').allTextContents());
    for (const way of await guide.locator('.fg-ways button').all()) {
      const label = (await way.locator('b').textContent())!;
      const picking = page.waitForEvent('filechooser'); await way.click(); expect((await picking).isMultiple()).toBe(true);
      const { from, to } = FAMILIES.flatMap((f) => f.ways).find((w) => w.label === label)!;
      await page.locator('main input[type=file]').first().setInputFiles({ name: `a.${from}`, mimeType: '', buffer: Buffer.from('x') });
      await expect(page.locator('.ws-pick select'), label).toHaveValue(to);
      await expect(guide).toHaveCount(0); // only work on the page now
      await page.getByRole('button', { name: 'Clear' }).click();
      await kinds.nth(n).check();
    }
  }
  expect(new Set(names).size).toBe(names.length);
  expect(names.filter((name) => !known.has(name.toLowerCase()))).toEqual([]);
  await page.locator('main input[type=file]').first().setInputFiles(names.map((name) => ({ name: `a.${name.toLowerCase()}`, mimeType: '', buffer: Buffer.from('x') })));
  await expect(page.locator('.ws-file')).toHaveCount(names.length);
  await expect(page.locator('.ws-notice')).toHaveCount(0);
});

test('addresses of the old tools still lead somewhere useful', async ({ page }) => {
  for (const old of ['/tools', '/tools/pictures', '/tools/resize-picture', '/tools/pdf', '/tools/merge-pdf', '/tools/word-to-pdf', '/tools/no-such-tool', '/merge-pdfs', '/image-to-text', '/image-conversion']) {
    await page.goto(old);
    await expect(page).toHaveURL('/');
    await expect(page.locator('.ws-drop')).toBeVisible();
  }
  for (const old of ['/tools/web', '/tools/qr-code']) {
    await page.goto(old);
    await expect(page).toHaveURL('/qr-code');
    await expect(page).toHaveTitle('QR code | Stationarry');
  }
});
