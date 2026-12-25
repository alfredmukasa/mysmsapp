import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { expect, fixture, signIn, test } from './helpers';

const MB = 1024 * 1024;
/** The speech clip as a valid 120 MB MP4: random filler in a standard `free` box after the video. */
function bigVideo(file: string) {
  const filler = 120 * MB;
  const head = Buffer.alloc(8);
  head.writeUInt32BE(filler, 0); head.write('free', 4);
  fs.writeFileSync(file, Buffer.concat([fs.readFileSync(fixture('speech.mp4')), head, randomBytes(filler - 8)]));
  return fs.statSync(file).size;
}

test('a 120 MB file resumes after an interrupted upload, is transcribed and then removed', async ({ page }, info) => {
  test.setTimeout(400_000);
  const file = info.outputPath('big.mp4');
  const size = bigVideo(file);
  const total = Math.ceil(size / (8 * MB));
  let parts: string[] = [];
  let upload = '';
  page.on('requestfinished', (r) => {
    const m = /\/api\/uploads\/([\w-]+)\/parts\/(\d+)$/.exec(r.url());
    if (m) { upload = m[1]; parts.push(m[2]); }
  });
  await signIn(page);
  const begin = async () => {
    await page.locator('input[type=file]').setInputFiles(file);
    await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
  };
  await page.goto('/video-downloader');
  // Hold back the later parts so the interruption always lands mid-upload.
  await page.route(/\/parts\/(6|7|8|9|\d\d)$/, () => new Promise(() => undefined));
  await begin();
  await expect.poll(() => parts.length, { timeout: 60_000, intervals: [50] }).toBeGreaterThanOrEqual(4);
  await page.reload(); // the interruption
  const first = upload;
  const stored = (await (await page.request.get(`/api/uploads/${first}`)).json()).received.length;
  expect(stored).toBeGreaterThanOrEqual(4);
  expect(stored).toBeLessThan(total);

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  parts = [];
  await begin();
  await expect(page.locator('.vt-prog')).toContainText('Uploading');
  await expect(page.getByRole('region', { name: 'Transcript' })).toContainText(/quick brown fox/i, { timeout: 300_000 });
  expect(upload).toBe(first);
  expect(parts.length).toBeLessThanOrEqual(total - stored); // only what was missing
  expect((await page.request.get(`/api/uploads/${first}`)).status()).toBe(404);
  fs.rmSync(file);
});

test.describe('limits', () => {
  test.use({ allow: [[/status of 413/], { scope: 'test' }] });
test('size limits are explained before anything is uploaded', async ({ page }) => {
  await signIn(page);
  await page.goto('/video-downloader');
  const sizes = await page.evaluate(async () => {
    const make = (size: number) => fetch('/api/uploads', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ purpose: 'transcribe', name: 'a.mp4', size }) }).then((r) => r.status);
    return [await make(1024 ** 3), await make(1024 ** 3 + 1).catch(() => 0)];
  });
  expect(sizes).toEqual([201, 413]);
});
});
