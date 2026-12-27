import fs from 'node:fs';
import { VIDEO, expect, fixture, signIn, test } from './helpers';
import { makePdf, openPdf } from './made';

// One container does all the work here, so a job may first wait for the recordings of other tests.
test.describe.configure({ timeout: 420_000 });
const DONE = { timeout: 300_000 };
const job = async (page: import('@playwright/test').Page) => (await (await page.request.get('/api/jobs')).json()).jobs[0];

// Being asked to wait is normal when several people use one container.
const BUSY = /status of 503/;

test.describe('links', () => {
  test.use({ allow: [[BUSY], { scope: 'test' }] });
test('a link can be read, played, downloaded and transcribed', async ({ page }) => {
  await signIn(page);
  await page.goto('/video-downloader');
  await page.getByLabel('Video link').fill(VIDEO);
  await expect(page.getByRole('heading', { name: 'speech' })).toBeVisible({ timeout: 90_000 });

  const video = page.locator('video');
  await video.evaluate((v: HTMLVideoElement) => { v.muted = true; return v.play(); });
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 60_000 }).toBeGreaterThan(1);
  expect(await video.evaluate((v: HTMLVideoElement) => [v.videoWidth, v.videoHeight, v.error])).toEqual([320, 240, null]);

  const saving = page.waitForEvent('download', { timeout: 120_000 });
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  const saved = await saving;
  expect(saved.suggestedFilename()).toBe('speech.mp4');
  expect(fs.readFileSync(await saved.path()).subarray(4, 8).toString()).toBe('ftyp');

  await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
  await expect(page.locator('.vt-prog[data-state=running]')).toBeVisible(); // beside the finished download
  await expect(page.getByRole('region', { name: 'Transcript' })).toContainText(/quick brown fox jumps over the lazy dog/i, DONE);

  await page.goto('/account');
  const done = page.locator('#activity .ac-last li');
  await expect(done).toHaveCount(2);
  await expect(done.nth(0)).toContainText('Transcript');
  await expect(done.nth(1)).toContainText(/speech\.mp4\s*Video saved/);
});
});

test('an uploaded recording appears part by part, surviving a refresh, and its upload is removed', async ({ page }) => {
  await signIn(page);
  await page.goto('/video-downloader');
  await page.locator('input[type=file]').setInputFiles(fixture('speech-long.mp4')); // 67 seconds: three parts
  await expect(page.getByText('Uploaded privately and deleted after transcribing.')).toBeVisible();
  await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
  await expect.poll(async () => (await job(page))?.status, DONE).toMatch(/queued|running/);
  const { id } = await job(page);
  const transcript = page.getByRole('region', { name: 'Transcript' });
  await expect(transcript.getByText('Part 1', { exact: true })).toBeVisible(DONE);
  await expect(transcript).toContainText(/lazy dog/i);
  expect((await job(page)).status).toBe('running'); // the text is there before the end
  await page.reload();
  await expect(page.locator('.vt-prog')).toBeVisible();
  await expect(transcript.getByText('Part 1', { exact: true })).toBeVisible();
  await expect(page.locator('.vt-prog[data-state=done]')).toContainText('Transcript ready', DONE);
  await expect(transcript.locator('.vt-part')).toHaveText(['Part 1', 'Part 2', 'Part 3']);
  expect((await job(page)).id).toBe(id); // the same job, not a new one
  expect((await page.request.get(`/api/jobs/${id}/result`)).status()).toBe(200);
});

test('leaving the page keeps the job, Cancel ends it', async ({ page }) => {
  await signIn(page);
  await page.goto('/video-downloader');
  await page.locator('input[type=file]').setInputFiles(fixture('speech.mp4'));
  await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
  await expect.poll(async () => (await job(page))?.status, DONE).toMatch(/queued|running/);
  await page.getByRole('link', { name: 'Messages' }).click();
  await expect(page.getByRole('heading', { name: 'Messages', level: 1 })).toBeVisible();
  expect((await job(page)).status).toMatch(/queued|running|done/);
  await page.getByRole('link', { name: 'Video' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.vt-prog')).toBeHidden();
  await expect.poll(async () => (await job(page)).status).toBe('cancelled');
});

test.describe('without the plan', () => {
  // Being told the plan is needed is an error to the browser's console, and a normal answer to us.
  test.use({ allow: [[/status of 402/], { scope: 'test' }] });
  test('the free try: too long is refused and given back, a short one works, the next needs the plan', async ({ page }) => {
    await signIn(page, { plan: false });
    const freeLeft = async () => (await (await page.request.get('/api/account')).json()).freeLeft;
    const upload = async (name: string) => {
      await page.goto('/video-downloader');
      await page.locator('input[type=file]').setInputFiles(fixture(name));
      await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
    };
    await upload('speech-long.mp4'); // 67 seconds; the limit here is one minute
    await expect(page.locator('.vt-prog[data-state=error]')).toContainText('The free try is for recordings up to 1 minute', DONE);
    expect(await freeLeft()).toBe(true);
    await upload('speech.mp4');
    await expect(page.getByRole('region', { name: 'Transcript' })).toContainText(/lazy dog/i, DONE);
    expect(await freeLeft()).toBe(false);
    await upload('speech.mp4');
    const prompt = page.locator('.acc-prompt');
    await expect(prompt).toContainText('monthly plan');
    await prompt.getByRole('link', { name: 'See the plan' }).click();
    await expect(page.getByRole('button', { name: 'Get the monthly plan' })).toBeVisible();
  });
});

test('a spreadsheet is converted to PDF by the server', async ({ page }) => {
  await signIn(page);
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(fixture('sheet.csv'));
  await page.locator('.ws-go').first().click();
  const saving = page.waitForEvent('download', { timeout: 120_000 });
  await page.locator('a[download="sheet.pdf"]').first().click({ timeout: 120_000 });
  const saved = await saving;
  expect(saved.suggestedFilename()).toBe('sheet.pdf');
  expect(fs.readFileSync(await saved.path()).subarray(0, 5).toString()).toBe('%PDF-');
});

test.describe('Word to PDF, exact copy', () => {
  test.use({ allow: [[/status of 401/], { scope: 'test' }] });
  test('asks a visitor to sign in, then the server makes the PDF and it goes where the person chose', async ({ page }) => {
    const convert = async () => {
      await page.goto('/tools/word-to-pdf');
      await page.locator('main input[type=file]').first().setInputFiles(fixture('office.docx'));
      await page.getByRole('radio', { name: 'Exact copy' }).check();
      await page.getByRole('button', { name: 'Convert to PDF' }).click();
    };
    await convert();
    await expect(page.locator('main').getByRole('alert')).toContainText(/sign in/i);
    await signIn(page);
    await convert();
    const link = page.locator('.tl-done a[download="office.pdf"]');
    await expect(link).toBeVisible(DONE);
    const waiting = page.waitForEvent('download');
    await link.click();
    const pages = await openPdf(fs.readFileSync(await (await waiting).path()));
    expect(pages[0].text.length).toBeGreaterThan(5);

    await page.goto('/account');
    await page.getByRole('radio', { name: 'Cloud' }).check();
    await expect(page.getByRole('radio', { name: 'Cloud' })).toBeChecked();
    await page.goto('/tools/rotate-pdf');
    await expect(page.locator('.tl-safe')).toContainText('saved to Cloud, as you chose');
    await page.locator('main input[type=file]').first().setInputFiles(await makePdf('plan.pdf', ['Keep me']));
    await page.getByRole('button', { name: 'Rotate', exact: true }).click();
    await expect(page.getByText('Saved to Cloud')).toBeVisible();
    await page.goto('/account');
    await expect(page.getByText('No files stored right now')).toHaveCount(0);
  });
});

test.describe('problems', () => {
  test.use({ allow: [[/status of (400|401|503)/], { scope: "test" }] });
  test('unreadable, internal and signed-out requests explain themselves', async ({ page }) => {
    // Links wait their turn when other tests keep the container busy.
    test.setTimeout(300_000);
    const answer = (name: string) => page.waitForResponse((r) => r.url().endsWith('/api/media/info') && r.status() !== 503 && (r.request().postData() ?? '').includes(name), { timeout: 130_000 });
    await page.goto('/video-downloader');
    await page.getByLabel('Video link').fill(VIDEO);
    await expect(page.locator('.ws-notice')).toContainText('Sign in');
    await signIn(page);
    await page.goto('/video-downloader');
    await page.getByLabel('Video link').fill('http://169.254.169.254/latest/meta-data');
    await expect(page.locator('.ws-notice')).toContainText('not allowed');
    const missing = answer('missing.mp4');
    await page.getByLabel('Video link').fill('http://fixtures.mysms.test/missing.mp4');
    expect((await missing).status()).toBe(400);
    await expect(page.locator('.ws-notice')).toBeVisible();
    await expect(page.locator('.ws-notice')).not.toContainText('not allowed');
    // A redirect to an internal address is stopped at the container's edge.
    const internal = answer('to-internal.mp4');
    await page.getByLabel('Video link').fill('http://fixtures.mysms.test/to-internal.mp4');
    expect((await internal).status()).toBe(400);
    await expect(page.locator('.ws-notice')).toBeVisible();
    await expect(page.locator('.vt-player')).toHaveCount(0);
  });
});
