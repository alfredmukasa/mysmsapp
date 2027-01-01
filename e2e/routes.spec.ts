/** Every way a document can be converted: what arrives, what its report says, and both sides of Compare. */
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from './helpers';
import { addFiles, go, openPdf, save, wordXml, type Input } from './made';
import { openDocx, sample } from './conversion';
import { form } from './papers';
import type { Page } from '@playwright/test';

const raw = (name: string, mimeType: string, text: string): Input => ({ name, mimeType, buffer: Buffer.from(text) });
const LIST = raw('list.csv', 'text/csv', 'Item,Quantity,Total\nNotebook,2,$12.00\nFolder,1,$3.00\n');
const NOTE = raw('note.eml', 'message/rfc822', ['From: Ann <ann@example.test>', 'To: Ben <ben@example.test>', 'Subject: Notebook order', 'Date: Fri, 1 Jan 2027 10:00:00 +0000', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', 'Please send two more notebooks.', ''].join('\r\n'));
const card = (page: Page) => page.locator('.ws-file .qy');
const run = async (page: Page, file: Input, job: string, mode?: string) => { await page.goto('/'); await addFiles(page, file, job); if (mode) await page.getByRole('radio', { name: mode, exact: true }).check(); await go(page, 'Convert'); return (await save(page)).data; };
/** Opens Compare and waits until both sides show a page. */
async function bothSides(page: Page) {
  await page.getByRole('button', { name: 'Compare' }).click(); const sides = page.locator('.cm-side'); await expect(sides).toHaveCount(2);
  for (const i of [0, 1]) await expect(sides.nth(i).locator('canvas').first()).toBeVisible({ timeout: 30_000 }); await page.keyboard.press('Escape');
}
const wordOf = async (page: Page): Promise<Input> => ({ name: 'invoice.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: await run(page, sample('sheet-test.xlsx'), 'word') });
const said = async (data: Buffer) => (await openPdf(data)).map((p) => p.text).join(' ');

test('Excel becomes PDF with its picture, and CSV without, which its report says', async ({ page }) => {
  expect(await said(await run(page, sample('sheet-test.xlsx'), 'pdf'))).toContain('$12.00'); await expect(card(page)).toHaveAttribute('data-quality', 'good'); await expect(card(page)).toContainText('1 of 1 picture included'); await bothSides(page);
  expect((await run(page, sample('sheet-test.xlsx'), 'csv')).toString()).toContain('Notebook,2,$12.00'); await expect(card(page)).toHaveAttribute('data-quality', 'check'); await expect(card(page)).toContainText(/picture/); await expect(page.getByRole('button', { name: 'Compare' })).toHaveCount(0);
});

test('CSV becomes Word in three ways, and PDF and Excel', async ({ page }) => {
  for (const mode of ['Smart Conversion', 'Fully Editable']) { const doc = await openDocx(await run(page, LIST, 'word', mode)); expect(doc.tables[0].map((r) => r.join('|'))).toEqual(['Item|Quantity|Total', 'Notebook|2|$12.00', 'Folder|1|$3.00']); await expect(card(page)).toHaveAttribute('data-quality', 'good'); await bothSides(page); }
  const copy = await openDocx(await run(page, LIST, 'word', 'Preserve Original')); expect(copy.drawings).toHaveLength(1); expect(copy.text).not.toContain('Notebook'); await expect(card(page)).toContainText('1 of 1 page copied');
  expect(await said(await run(page, LIST, 'pdf'))).toContain('Notebook'); await expect(card(page)).toHaveAttribute('data-quality', 'good'); await bothSides(page);
  await run(page, LIST, 'excel'); await expect(card(page)).toHaveAttribute('data-quality', 'good'); await bothSides(page);
});

test('Word becomes PDF with its picture, and Excel with its table', async ({ page }) => {
  const word = await wordOf(page);
  expect(await said(await run(page, word, 'pdf'))).toContain('Sample invoice'); await expect(card(page)).toHaveAttribute('data-quality', 'good'); await expect(card(page)).toContainText('1 of 1 picture included'); await bothSides(page);
  await run(page, word, 'excel'); await expect(card(page)).toBeVisible(); await bothSides(page);
});

test('a PDF becomes Excel, and what stays behind is said', async ({ page }) => {
  await run(page, sample('colour-test.pdf'), 'excel'); await expect(card(page)).toHaveAttribute('data-quality', 'check'); await expect(card(page)).toContainText(/picture/); await page.getByRole('button', { name: 'Report' }).click(); await expect(card(page)).toContainText('Words around them were left out'); await bothSides(page);
});

test('an email becomes PDF and Word', async ({ page }) => {
  expect(await said(await run(page, NOTE, 'pdf'))).toContain('two more notebooks'); await expect(card(page)).toHaveAttribute('data-quality', 'good'); await bothSides(page);
  expect(await wordXml(await run(page, NOTE, 'word'))).toContain('two more notebooks'); await expect(card(page)).toHaveAttribute('data-quality', 'good'); await bothSides(page);
});

test('text holds only words, so it has no report', async ({ page }) => {
  for (const file of [await form(), await wordOf(page), NOTE]) { await run(page, file, 'txt'); await expect(card(page)).toHaveCount(0); }
});

test('a real slideshow, as our server’s own program prints it, is found complete', async ({ page }) => {
  const at = (name: string) => fs.readFileSync(path.join(import.meta.dirname, 'fixtures/conversion', name));
  await page.route('**/api/config', async (route) => { const res = await route.fetch(); await route.fulfill({ json: { ...(await res.json()), user: { email: 'someone@example.com', name: 'Someone', admin: false, paid: true, tier: 'max', saveTo: 'device' } } }); });
  await page.route('**/convert-to-image', (route) => route.fulfill({ contentType: 'application/pdf', body: at('slides.pdf') })); await page.goto('/');
  await page.locator('main input[type=file]').first().setInputFiles({ name: 'slides.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: at('slides.pptx') });
  await page.locator('.ws-pick select').first().selectOption('pdf'); await go(page, 'Convert'); await expect(card(page)).toHaveAttribute('data-quality', 'good'); await expect(card(page)).toContainText('1 of 1 picture included'); await expect(card(page)).toContainText('All text included');
  await page.getByRole('button', { name: 'Compare' }).click(); await expect(page.locator('.cm-side').nth(0)).toContainText('can’t be shown here'); await expect(page.locator('.cm-side').nth(1).locator('canvas').first()).toBeVisible();
});
