/**
 * Every tool that runs in the browser itself. The shared `test` also fails on a blocked script or
 * a call to another host, so against a built copy (E2E_BASE_URL) this proves the content policy
 * leaves the tools working and that files stay on the device.
 */
import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, fixture, test } from './helpers';
import { makePdf, openPdf, photo, wordXml } from './made';

/** A picture of some words, drawn by the browser. */
const picture = (page: Page, text: string) => page.evaluate((words) => {
  const c = Object.assign(document.createElement('canvas'), { width: 900, height: 200 });
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, 900, 200);
  g.fillStyle = '#000'; g.font = '64px Arial'; g.fillText(words, 40, 120);
  return c.toDataURL('image/png').split(',')[1];
}, text).then((b64) => ({ name: 'words.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') }));

type Input = { name: string; mimeType: string; buffer: Buffer };
async function convert(page: Page, file: Input | string, to: string): Promise<Input & { text: string }> {
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(file);
  await page.locator('.ws-pick select').selectOption(to);
  await page.locator('.ws-go').first().click();
  await expect(page.locator('.ws-file .ws-mark')).toHaveAttribute('data-status', 'done', { timeout: 45_000 });
  const link = page.locator('.ws-result').first();
  await expect(link).toBeVisible();
  const text = await page.locator('.ws-text').inputValue({ timeout: 500 }).catch(() => '');
  const saved = page.waitForEvent('download');
  await link.click();
  const file2 = await saved;
  return { name: file2.suggestedFilename(), mimeType: 'application/pdf', buffer: fs.readFileSync(await file2.path()), text };
}

test('text in a picture is read on the device', async ({ page }) => {
  await page.goto('/');
  const { name, text } = await convert(page, await picture(page, 'Meet me at seven'), 'txt');
  expect(name).toBe('words.txt');
  expect(text).toMatch(/meet me at seven/i);
});

test('a picture becomes a PDF', async ({ page }) => {
  await page.goto('/');
  const pdf = await convert(page, await picture(page, 'One page'), 'pdf');
  expect(pdf.buffer.subarray(0, 5).toString()).toBe('%PDF-');
});

test('a Word document becomes a PDF, which can be read and turned back', async ({ page }) => {
  const pdf = await convert(page, fixture('office.docx'), 'pdf');
  expect(pdf.buffer.subarray(0, 5).toString()).toBe('%PDF-');
  const { text } = await convert(page, pdf, 'txt');
  expect(text.trim().length).toBeGreaterThan(5);
  const word = await convert(page, pdf, 'word');
  expect(word.name).toBe('office.docx');
  expect(await wordXml(word.buffer)).toContain(text.trim().split(/\s+/)[0]);
});

test('a PDF full of photos gets smaller, and one that cannot is left alone', async ({ page }) => {
  await page.goto('/');
  const heavy = await makePdf('heavy.pdf', ['Our trip'], await photo(page, 2200, 2200));
  const small = await convert(page, heavy, 'compress');
  expect(small.buffer.length).toBeLessThan(heavy.buffer.length * 0.6);
  expect((await openPdf(small.buffer)).map((p) => p.text)).toEqual(['Our trip']);
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(await makePdf('tiny.pdf', ['Hello']));
  await page.locator('.ws-pick select').selectOption('compress');
  await page.locator('.ws-go').first().click();
  await expect(page.locator('.ws-file')).toContainText('already as small as it can go');
});
