/**
 * Several files on Convert at once, each with its own job: what each one offers, what the main
 * button starts, and what it leaves alone.
 */
import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, fixture, test } from './helpers';
import { addFiles, asPhoto, choose, makePdf, openPdf, photo, pictureInfo, save } from './made';

const office = () => ({ name: 'office.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: fs.readFileSync(fixture('office.docx')) });
const row = (page: Page, name: string) => page.locator('.ws-file').filter({ has: page.locator('.ws-file-name', { hasText: name }) });
const job = (page: Page, name: string) => row(page, name).locator('select');
const mark = (page: Page, name: string) => row(page, name).locator('.ws-mark');
const main = (page: Page) => page.locator('.ws-go');
/** The big card at the top. It floats gently, so it never counts as standing still, and a forced click
 *  does not notice the top bar: with the page scrolled down it would press "Sign up" instead. */
const topList = async (page: Page) => { await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await page.locator('.ws-card-out').click({ force: true }); return page.locator('.ws-viz .ws-menu button'); };
/** Notes how many files were ever being worked on at the same moment, and each file that was started. */
const watch = (page: Page) => page.evaluate(() => {
  const seen = { most: 0, started: [] as string[] }; Object.assign(window, { seen });
  let before = new Set<string>();
  new MutationObserver(() => {
    const now = new Set([...document.querySelectorAll('.ws-file.is-running .ws-file-name')].map((e) => e.textContent!));
    seen.most = Math.max(seen.most, now.size);
    now.forEach((n) => { if (!before.has(n)) seen.started.push(n); });
    before = now;
  }).observe(document.querySelector('main')!, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
});
const seen = (page: Page) => page.evaluate(() => (window as unknown as { seen: { most: number; started: string[] } }).seen);

const PICTURE = ['JPG', 'PNG', 'WebP', 'PDF', 'Text (OCR)', 'Compress', 'Resize', 'Crop', 'Rotate'];
const PDF = ['Word', 'Excel', 'Text', 'Compress', 'Split'];

test('each file offers only the jobs that suit it, in its own list and in the one at the top', async ({ page }) => {
  await page.goto('/');
  await addFiles(page, [asPhoto('beach.jpg', await photo(page, 300, 200)), await makePdf('plan.pdf', ['One']), office(), { name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Hi') }, { name: 'shot.cr2', mimeType: '', buffer: Buffer.from('raw') }]);
  for (const [name, jobs] of [['beach.jpg', PICTURE], ['plan.pdf', PDF], ['office.docx', ['PDF', 'Excel', 'Text']], ['notes.md', ['PDF']], ['shot.cr2', ['JPG', 'PNG', 'WebP']]] as const) {
    await expect(job(page, name).locator('option:not([hidden])')).toHaveText([...jobs]);
    await row(page, name).locator('.ws-file-name').click();
    await expect(await topList(page)).toHaveText([...jobs]);
    await page.locator('h1').click();
    // Nobody chose yet, so nothing is chosen for them, unless there is only one thing to do.
    await expect(job(page, name)).toHaveValue(jobs.length === 1 ? 'pdf' : '');
  }
});

test('one press does every job that is ready, side by side, and leaves the rest alone', async ({ page }) => {
  await page.goto('/');
  const big = await photo(page, 2400, 1800);
  await addFiles(page, [asPhoto('face.jpg', big), asPhoto('later.jpg', await photo(page, 300, 200)), asPhoto('beach.jpg', big), await makePdf('plan.pdf', ['Alpha', 'Beta']), office(), asPhoto('unsure.jpg', await photo(page, 300, 200))], 'crop');
  await choose(page, 'Square');
  await job(page, 'later.jpg').selectOption('crop'); // no part is chosen
  await job(page, 'beach.jpg').selectOption('png');
  await job(page, 'plan.pdf').selectOption('txt');
  await job(page, 'office.docx').selectOption('pdf');
  await expect(row(page, 'later.jpg')).toContainText('Not set up yet');
  await watch(page);
  await expect(main(page)).toHaveText('Start 4 jobs');
  await main(page).click();
  for (const name of ['face.jpg', 'beach.jpg', 'plan.pdf', 'office.docx']) await expect(mark(page, name)).toHaveAttribute('data-status', 'done', { timeout: 60_000 });
  expect((await seen(page)).most).toBeGreaterThanOrEqual(2);
  expect((await seen(page)).most).toBeLessThanOrEqual(3);
  for (const name of ['later.jpg', 'unsure.jpg']) {
    await expect(mark(page, name)).toHaveAttribute('data-status', 'idle');
    await expect(row(page, name).locator('.ws-err')).toHaveCount(0);
  }
  await expect(page.locator('.ws-count')).toHaveText('4/6 done');
  const made = async (name: string) => save(page, row(page, name).locator('.ws-result'));
  const [face, beach, word] = [await made('face.jpg'), await made('beach.jpg'), await made('office.docx')];
  expect([face.name, pictureInfo(face.data)]).toMatchObject(['face-cropped.jpg', { width: 1800, height: 1800 }]);
  expect([beach.name, pictureInfo(beach.data)]).toMatchObject(['beach.png', { width: 2400, height: 1800 }]);
  expect(word.name).toBe('office.pdf'); expect((await openPdf(word.data)).length).toBeGreaterThan(0);

  // Pressing again with nothing ready says what is missing, and does no finished file a second time.
  await main(page).click();
  await expect(row(page, 'later.jpg')).toContainText('Choose the part to keep first');
  await expect(row(page, 'unsure.jpg')).toContainText('Choose what to do with it first');
  await job(page, 'unsure.jpg').selectOption('webp');
  await expect(main(page)).toHaveText('Convert 1 file');
  await main(page).click();
  await expect(mark(page, 'unsure.jpg')).toHaveAttribute('data-status', 'done');
  expect((await seen(page)).started.sort()).toEqual(['beach.jpg', 'face.jpg', 'office.docx', 'plan.pdf', 'unsure.jpg']);
});

test('a document can be converted by itself while a photo waits with its crop', async ({ page }) => {
  await page.goto('/');
  await addFiles(page, [asPhoto('face.jpg', await photo(page, 900, 600)), office()], 'crop');
  await choose(page, 'Square');
  await job(page, 'office.docx').selectOption('pdf');
  await row(page, 'office.docx').getByRole('button', { name: 'Convert only office.docx' }).click();
  await expect(mark(page, 'office.docx')).toHaveAttribute('data-status', 'done');
  await expect(mark(page, 'face.jpg')).toHaveAttribute('data-status', 'idle');
  await expect(page.getByLabel('Width')).toHaveValue('600'); // the part that was chosen is still there
  await expect(main(page)).toHaveText('Crop 1 file');
  // Until this file has a job of its own, there is nothing to give the others.
  await page.locator('main input[type=file]').first().setInputFiles({ ...office(), name: 'second.docx' });
  await row(page, 'second.docx').locator('.ws-file-name').click();
  await expect(page.getByRole('button', { name: /Use for all/ })).toHaveCount(0);
  await row(page, 'second.docx').getByRole('button', { name: 'Remove second.docx' }).click();
  await main(page).click();
  await expect(mark(page, 'face.jpg')).toHaveAttribute('data-status', 'done');
});

test('the list at the top changes the selected file and no other', async ({ page }) => {
  await page.goto('/');
  await addFiles(page, [asPhoto('face.jpg', await photo(page, 900, 600)), asPhoto('beach.jpg', await photo(page, 300, 200))], 'crop');
  await choose(page, 'Square');
  await row(page, 'beach.jpg').locator('.ws-file-name').click();
  await (await topList(page)).filter({ hasText: 'PDF' }).click();
  await expect(job(page, 'beach.jpg')).toHaveValue('pdf');
  await expect(job(page, 'face.jpg')).toHaveValue('crop');
  await main(page).click();
  await expect(page.locator('.ws-mark[data-status=done]')).toHaveCount(2);
  await (await topList(page)).filter({ hasText: 'PDF' }).click(); // the job it already has
  await expect(row(page, 'beach.jpg').locator('.ws-result')).toHaveCount(1);
  await row(page, 'face.jpg').locator('.ws-file-name').click();
  await expect(page.getByLabel('Width')).toHaveValue('600');
});

test('a choice made before adding files counts for the files it suits', async ({ page }) => {
  await page.goto('/');
  await (await topList(page)).filter({ hasText: 'PNG' }).click();
  await addFiles(page, [asPhoto('beach.jpg', await photo(page, 300, 200)), await makePdf('plan.pdf', ['One'])]);
  await expect(job(page, 'beach.jpg')).toHaveValue('png');
  await expect(job(page, 'plan.pdf')).toHaveValue('');
  // PDFs and pictures can each be joined, also when both are here.
  await page.locator('main input[type=file]').first().setInputFiles([asPhoto('hill.jpg', await photo(page, 300, 200)), await makePdf('more.pdf', ['Two'])]);
  await expect(job(page, 'hill.jpg')).toHaveValue(''); // added later, so it gets a choice of its own
  await page.getByRole('button', { name: 'Merge 2 PDFs' }).click();
  await page.getByRole('button', { name: 'Combine 2 images' }).click();
  await expect(page.locator('.ws-group .ws-result')).toHaveCount(2);
});
