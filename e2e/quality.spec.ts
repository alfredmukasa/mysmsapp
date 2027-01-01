/** Three ways to convert, a check of every finished file, and the original beside it. */
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { expect, test } from './helpers';
import { addFiles, go, openPdf, save, type Input } from './made';
import { asOfficeSees, hasOffice, openDocx, sample } from './conversion';
import { article, form, ledger, letter, marked, mixed } from './papers';
import { broken, busy, printed, workbook } from './sheets';
import type { Page } from '@playwright/test';

const SCAN = () => fs.readFileSync(path.join(import.meta.dirname, 'fixtures/conversion/scan.jpg'));
type Name = 'Smart Conversion' | 'Preserve Original' | 'Fully Editable';
const pick = (page: Page, mode: Name) => page.getByRole('radio', { name: mode, exact: true }).check();
async function convert(page: Page, file: Input, mode: Name = 'Smart Conversion') { await page.goto('/'); await addFiles(page, file, 'word'); await pick(page, mode); await go(page, 'Convert'); return openDocx((await save(page)).data); }
const card = (page: Page) => page.locator('.ws-file .qy');
const facts = (page: Page) => page.locator('.ws-file .qy-facts');
const again = async (page: Page, mode: Name) => { await pick(page, mode); await go(page, 'Convert'); return openDocx((await save(page)).data); };
/** How many pages LibreOffice makes of it, and how large. Left out where LibreOffice isn't installed. */
const laidOut = async (doc: Buffer) => (hasOffice ? openPdf(asOfficeSees('a.docx', doc)) : null);

test.describe('Preserve Original', () => {
  for (const name of ['sheet-test.xlsx', 'colour-test.pdf']) test(`copies ${name} page for page`, async ({ page }) => {
    const doc = await convert(page, sample(name), 'Preserve Original');
    expect(doc.text).toBe(''); expect(doc.tables).toHaveLength(0); expect(doc.drawings).toHaveLength(1); expect(doc.drawings[0].bytes).toBeGreaterThan(20_000);
    await expect(card(page)).toHaveAttribute('data-quality', 'good'); await expect(facts(page)).toContainText('1 of 1 page copied'); await expect(facts(page)).toContainText('Text is part of the picture');
    await expect(facts(page)).not.toContainText('All text included'); // nothing here can be edited, so nothing may say so
    const pages = await laidOut(await doc.zip.generateAsync({ type: 'nodebuffer' })); if (pages) expect(pages).toHaveLength(1);
    await page.getByRole('button', { name: 'Compare' }).click(); await expect(page.locator('.cm-say')).toContainText('No visible differences found.');
  });

  test('keeps pages of different sizes, and adds none', async ({ page }) => {
    const doc = await convert(page, await mixed(SCAN()), 'Preserve Original'); await expect(facts(page)).toContainText('4 of 4 pages copied');
    expect([...doc.xml.matchAll(/<w:pgSz [^>]*w:w="(\d+)" w:h="(\d+)"/g)].map((m) => [Number(m[1]) / 20, Number(m[2]) / 20])).toEqual([[612, 792], [612, 792], [792, 612], [612, 792]]);
    const pages = await laidOut(await doc.zip.generateAsync({ type: 'nodebuffer' })); if (pages) expect(pages.map((p) => [Math.round(p.width), Math.round(p.height)])).toEqual([[612, 792], [612, 792], [792, 612], [612, 792]]);
  });

  test('prints a sheet the way the file asks, and says what its print area leaves out', async ({ page }) => {
    const doc = await convert(page, await printed(), 'Preserve Original'); await expect(facts(page)).toContainText('6 of 6 pages copied'); expect(doc.drawings).toHaveLength(6); // as LibreOffice prints it: ten columns, then the last two
    await expect(card(page)).toHaveAttribute('data-quality', 'check'); await expect(card(page)).toContainText('The print area of “Plan” leaves out 36 filled cells.');
  });
});

test.describe('an Excel file with everything in it', () => {
  for (const mode of ['Smart Conversion', 'Fully Editable'] as const) test(`keeps every picture and chart beside its own cells: ${mode}`, async ({ page }) => {
    const doc = await convert(page, await busy(), mode);
    await expect(facts(page)).toHaveText('6 of 6 pictures included · 2 of 2 charts included · All text included'); await expect(card(page)).toHaveAttribute('data-quality', 'good');
    expect(doc.drawings).toHaveLength(8); expect(doc.files.filter((f) => /charts\/chart\d+\.xml$/.test(f))).toHaveLength(2);
    expect(doc.drawings.filter((d) => d.target).every((d) => d.bytes > 100)).toBe(true);
    // Each thing stands between the words of its own sheet, not at the end.
    const at = (s: string) => { const i = doc.xml.indexOf(s); expect(i, s).toBeGreaterThan(0); return i; }; const things = [...doc.xml.matchAll(/<wp:docPr /g)].map((m) => m.index);
    expect(things.filter((i) => i < at('Desk lamp')).length).toBeGreaterThanOrEqual(2); expect(things.filter((i) => i > at('Catalogue') && i < at('Sales')).length).toBeGreaterThanOrEqual(4);
    for (const words of ['Invoice 2041', '$12.00', '$1,234.50', '-$20.00', 'Desk lamp, blue']) expect(doc.text).toContain(words);
    expect(doc.text).not.toMatch(/secret/i); await page.getByRole('button', { name: 'Report' }).click(); await expect(card(page)).toContainText('One hidden sheet was left out.');
    if (mode === 'Smart Conversion') for (const [i, words] of ['Invoice 2041', 'Desk lamp'].entries()) expect((await laidOut(await doc.zip.generateAsync({ type: 'nodebuffer' })))?.[i].text ?? words).toContain(words);
  });

  test('what can’t come along is told before anyone downloads it, place by place', async ({ page }) => {
    await page.goto('/'); await addFiles(page, await broken(), 'word'); await go(page, 'Convert');
    await expect(card(page)).toHaveAttribute('data-quality', 'check'); await expect(page.locator('.ws-mark')).toHaveAttribute('aria-label', 'Done, but check it');
    await expect(facts(page)).toHaveText('Check this file. 1 of 4 pictures included · 0 of 1 chart included · All text included');
    for (const [where, why] of [['E6', 'we never fetch pictures from other computers'], ['E11', 'an old Windows format'], ['E16', 'it is damaged'], ['E21', 'a radar chart'], ['A6', 'a drawn line or arrow']]) await expect(card(page).locator('.tl-note').filter({ hasText: `Parts, cell ${where}:` })).toContainText(why);
    await expect(page.locator('.ws-result')).toContainText('Download anyway'); expect((await openDocx((await save(page)).data)).drawings).toHaveLength(1);
    await page.getByRole('button', { name: 'Use Preserve Original' }).click(); await expect(facts(page)).toContainText('1 of 1 page copied'); await expect(page.getByRole('radio', { name: 'Preserve Original' })).toBeChecked();
  });
});

test.describe('a PDF', () => {
  test('keeps its pictures, tables and the order of its words', async ({ page }) => {
    let doc = await convert(page, await letter()); await expect(facts(page)).toContainText('3 of 3 pictures included · 2 tables · All text included'); expect(doc.drawings).toHaveLength(3); expect(doc.xml).toMatch(/<w:(top|left) [^>]*w:val="single"[^>]*w:color="(?!000000|auto|FFFFFF)[0-9A-F]{6}"/);
    doc = await convert(page, await article(), 'Fully Editable'); const words = ['Alpha', 'Beta', 'Gamma', 'Delta'].map((w) => doc.text.indexOf(w)).filter((i) => i >= 0); expect(words).toEqual([...words].sort((a, b) => a - b)); await expect(facts(page)).toContainText('All text included');
    doc = await convert(page, await marked()); await page.getByRole('button', { name: 'Report' }).click(); await expect(card(page)).toContainText('slanted text is a picture now');
    doc = await convert(page, await form()); await expect(card(page)).toContainText('This PDF is signed digitally.'); await expect(card(page)).toContainText('the Word file itself is not signed'); expect(doc.text).toContain('Ada Example');
  });

  test('keeps prices in their rows when they stand outside the lines of the table', async ({ page }) => {
    const doc = await convert(page, await ledger()); await expect(card(page)).toHaveAttribute('data-quality', 'good');
    expect(doc.tables[0]).toEqual([['Code', 'Name', 'Price'], ['A-1', 'Desk lamp', '$1,234.50'], ['A-2', 'Blue lamp', '-$20.00'], ['A-3', 'Chair', '$99.50']]); expect(doc.fills[0][0]).toEqual(['0A3D4F', '0A3D4F', '0A3D4F']);
    expect(doc.tables[1]).toEqual([['Month', 'Score', 'Due'], ['January', '35', '01-01-2026'], ['February', '88', '19-03-2026']]); expect(doc.fills[1][1][1]).toBe('FFC7CF');
    expect(doc.tables[2]).toEqual([['Checked by the office']]); expect(doc.fills[2][0][0]).toMatch(/^FFF2DE$/i); expect(doc.drawings).toHaveLength(1); // the frame with its words
    const apart = doc.xml.split('Checked by the office')[0].split('</w:tbl>').pop()!; expect(Math.max(...[...apart.matchAll(/w:line="(\d+)"/g)].map((m) => Number(m[1])))).toBeGreaterThan(300); // the room above the note
    const out = await laidOut(await doc.zip.generateAsync({ type: 'nodebuffer' })); if (out) { expect(out).toHaveLength(2); expect(out[0].text).toMatch(/Ledger\s*Page 1 of 2/); expect(out[1].text).toMatch(/Ledger\s*Page 2 of 2/); }
  });

  test('with scans is read page by page, only when asked, and never twice', async ({ page }) => {
    let doc = await convert(page, await mixed(SCAN())); await expect(facts(page)).toContainText('1 page kept as a picture · 1 page read from a scan'); await expect(card(page)).toContainText('Page 2: This page is a picture');
    expect(doc.text.match(/Delivery note 77/g)).toHaveLength(1); // page 4 brought its words along, page 2 is a picture
    doc = await again(page, 'Fully Editable'); await expect(facts(page)).toContainText('2 pages read from a scan'); expect(doc.text.match(/Delivery note 77/g)).toHaveLength(2); expect(doc.text.match(/Driver: Sam Example/g)).toHaveLength(2); expect(doc.text.match(/Typed page/g)).toHaveLength(1);
    expect(doc.drawings).toHaveLength(2); // the logos, cut out of the scans
  });
});

/* ---- files that are broken on purpose ---- */

/** Puts a hand between the converter and the check. `n` counts how often a file was made. */
async function tamper(page: Page, change: (zip: JSZip, n: number) => Promise<void> | void, cut = false) {
  let n = 0;
  await page.exposeFunction('tamper', async (b64: string) => { n += 1; const zip = await JSZip.loadAsync(b64, { base64: true }); await change(zip, n); const out = await zip.generateAsync({ type: 'nodebuffer' }); return (cut ? out.subarray(0, out.length / 2) : out).toString('base64'); });
  await page.route(/\/src\/workspace\/office\/bookToWord\.ts(\?(?!real).*)?$/, (route) => route.fulfill({ contentType: 'text/javascript', body: `
    import * as real from '/src/workspace/office/bookToWord.ts?real';
    export const bookToWord = async (...a) => { const made = await real.bookToWord(...a); const bytes = new Uint8Array(await made.blob.arrayBuffer()); let s = ''; for (const b of bytes) s += String.fromCharCode(b);
      const back = atob(await window.tamper(btoa(s))); return { ...made, blob: new Blob([Uint8Array.from(back, (c) => c.charCodeAt(0))]) }; };` }));
  return () => n;
}
const edit = async (zip: JSZip, file: string, by: (s: string) => string) => { const was = await zip.file(file)!.async('string'); const now = by(was); expect(now).not.toBe(was); zip.file(file, now); };
/** The drawing goes, the picture stays in the folder: a count of files would not notice. */
const undraw = (zip: JSZip) => edit(zip, 'word/document.xml', (s) => s.replace(/<w:drawing>.*?<\/w:drawing>/s, ''));

test.describe('a finished file that is broken', () => {
  test('a picture nobody can see is noticed, though its file is still there, and mended once', async ({ page }) => {
    const made = await tamper(page, (zip, n) => (n === 1 ? undraw(zip) : undefined)); const doc = await convert(page, sample('sheet-test.xlsx'));
    expect(made()).toBe(2); expect(doc.drawings).toHaveLength(1); await expect(card(page)).toHaveAttribute('data-quality', 'good'); await page.getByRole('button', { name: 'Report' }).click(); await expect(card(page)).toContainText('it was mended and checked again');
  });
  test('when mending doesn’t help it stops and leaves the choice', async ({ page }) => {
    const made = await tamper(page, undraw); const doc = await convert(page, sample('sheet-test.xlsx')); expect(made()).toBe(2); expect(doc.files.some((f) => f.startsWith('word/media/'))).toBe(true);
    await expect(card(page)).toHaveAttribute('data-quality', 'check'); await expect(facts(page)).toContainText('0 of 1 picture included'); await expect(card(page)).toContainText('A picture is missing from the Word file'); await expect(page.locator('.ws-result')).toContainText('Download anyway');
    await expect(page.getByRole('radio', { name: 'Smart Conversion' })).toBeChecked(); // nobody changed the setting behind the person's back
    await page.getByRole('button', { name: 'Compare' }).click(); await expect(page.locator('.cm-page mark').first()).toContainText('1 picture not included');
  });
  for (const [what, change, cut] of [
    ['whose picture file is gone', (zip: JSZip) => { zip.remove(Object.keys(zip.files).find((f) => /^word\/media\/./.test(f))!); }, false],
    ['whose picture is rubbish', (zip: JSZip) => { zip.file(Object.keys(zip.files).find((f) => /^word\/media\/./.test(f))!, 'not a picture'); }, false],
    ['whose text is cut off', (zip: JSZip) => edit(zip, 'word/document.xml', (s) => s.slice(0, -200)), false],
    ['that ends half-way', () => {}, true],
  ] as const) test(`one ${what} is never handed out`, async ({ page }) => {
    const made = await tamper(page, change as (zip: JSZip) => void, cut); await page.goto('/'); await addFiles(page, sample('sheet-test.xlsx'), 'word'); await page.locator('.ws-go').click();
    await expect(page.locator('.ws-mark')).toHaveAttribute('data-status', 'error'); await expect(page.locator('.ws-err')).toContainText('The finished file was damaged, so it was kept back.'); expect(made()).toBe(2);
    await expect(page.locator('.ws-result')).toHaveCount(0); await expect(page.locator('.ws-go')).toHaveText('Try again'); await expect(page.getByRole('button', { name: /^ZIP/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Use Preserve Original' }).click(); await expect(page.locator('.ws-mark')).toHaveAttribute('data-status', 'done'); await expect(facts(page)).toContainText('1 of 1 page copied');
  });

  test('words, swapped pictures, doubled text and lost tables are noticed too', async ({ page }) => {
    const good = await convert(page, sample('colour-test.pdf')); const whole = await good.zip.generateAsync({ type: 'nodebuffer' });
    const bad = async (by: (zip: JSZip) => unknown) => { const zip = await JSZip.loadAsync(whole); await by(zip); return (await zip.generateAsync({ type: 'nodebuffer' })).toString('base64'); };
    const other = fs.readFileSync(path.join(import.meta.dirname, 'fixtures/conversion/seal.png')); const media = good.files.find((f) => /^word\/media\/./.test(f))!;
    const cases = { same: whole.toString('base64'), word: await bad((z) => edit(z, 'word/document.xml', (s) => s.replace('Notebook', ''))), swapped: await bad((z) => z.file(media, other)), table: await bad((z) => edit(z, 'word/document.xml', (s) => s.replace(/<w:tbl>.*?<\/w:tbl>/s, ''))), flat: await bad((z) => edit(z, 'word/document.xml', (s) => s.replace(/<wp:extent cx="\d+"/, '<wp:extent cx="0"'))), wide: await bad((z) => edit(z, 'word/document.xml', (s) => s.replace(/<wp:extent cx="(\d+)"/, (_, n) => `<wp:extent cx="${Number(n) * 2}"`))), lead: await bad((z) => edit(z, 'word/_rels/document.xml.rels', (s) => s.replace(/Target="media\/[^"]*"/, 'Target="media/none.png"'))) };
    const said = await page.evaluate(async ([files, pdf]) => {
      const at = '/src/workspace/'; const [{ checkPdfInWord }, { insidePdf }, { pdfToWord }] = await Promise.all([import(/* @vite-ignore */ `${at}quality/check.ts`), import(/* @vite-ignore */ `${at}quality/inspect.ts`), import(/* @vite-ignore */ `${at}pdf/pdfToWord.ts`)]);
      const open = (b64: string) => new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]); const file = new File([open(pdf as string)], 'colour-test.pdf', { type: 'application/pdf' }); const made = await pdfToWord(file); const source = await insidePdf(file); const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(files as Record<string, string>)) { const r = await checkPdfInWord(open(v), { ...made, source, mode: 'smart' }); out[k] = `${r.level}: ${r.issues.map((l: { what: string }) => l.what).join(' ')}`; } return out;
    }, [cases, sample('colour-test.pdf').buffer.toString('base64')] as const);
    expect(said.same).toBe('good: '); expect(said.word).toMatch(/^check: 1 piece of text didn’t arrive: “Notebook”/); expect(said.swapped).toMatch(/^check: The wrong picture stands in place of/); expect(said.table).toMatch(/^check: .*1 table missing/); expect(said.flat).toMatch(/^broken: .*it has no size/); expect(said.wide).toMatch(/^check: .*is stretched/); expect(said.lead).toMatch(/^broken: /);
  });
});

/* ---- several files at once ---- */

const row = (page: Page, name: string) => page.locator('.ws-file').filter({ has: page.locator('.ws-file-name', { hasText: name }) });
const settled = async (page: Page, names: string[]) => { for (const n of names) await expect(row(page, n).locator('.ws-mark')).toHaveAttribute('data-status', /done|error/, { timeout: 60_000 }); };

test.describe('a pile of files', () => {
  test('each keeps its own way of converting, its own report and its own words', async ({ page }) => {
    await page.goto('/'); await addFiles(page, [sample('sheet-test.xlsx'), sample('colour-test.pdf'), await broken()]); for (const n of ['sheet-test.xlsx', 'colour-test.pdf', 'broken.xlsx']) await row(page, n).locator('select').selectOption('word');
    await row(page, 'sheet-test.xlsx').locator('.ws-file-name').click(); await pick(page, 'Preserve Original'); await row(page, 'colour-test.pdf').locator('.ws-file-name').click(); await expect(page.getByRole('radio', { name: 'Smart Conversion' })).toBeChecked(); await pick(page, 'Fully Editable');
    await expect(row(page, 'sheet-test.xlsx').locator('.ws-file-meta')).toContainText('Preserve Original'); await expect(row(page, 'broken.xlsx').locator('.ws-file-meta')).not.toContainText(/Original|Editable/);
    await page.locator('.ws-go').click(); await settled(page, ['sheet-test.xlsx', 'colour-test.pdf', 'broken.xlsx']);
    await expect(row(page, 'sheet-test.xlsx').locator('.qy-facts')).toContainText('page copied'); await expect(row(page, 'colour-test.pdf').locator('.qy-facts')).toContainText('1 table · All text included'); await expect(row(page, 'broken.xlsx').locator('.qy')).toHaveAttribute('data-quality', 'check');
    // The ZIP says first which file needs a look.
    await page.getByRole('button', { name: 'ZIP (3)' }).click(); await expect(page.locator('.qy-zip')).toContainText('Check this file first: broken.xlsx'); const waiting = page.waitForEvent('download'); await page.locator('.qy-zip').getByRole('button').click();
    const zip = await JSZip.loadAsync(fs.readFileSync(await (await waiting).path())); expect(Object.keys(zip.files).sort()).toEqual(['broken.docx', 'colour-test.docx', 'sheet-test.docx']);
    const inside = async (n: string) => (await openDocx(await zip.file(n)!.async('nodebuffer'))); expect((await inside('sheet-test.docx')).text).toBe(''); expect((await inside('broken.docx')).text).not.toContain('Notebook'); expect((await inside('colour-test.docx')).text).not.toContain('Three');
    // Another way of converting makes only that file's result and report go away.
    await row(page, 'colour-test.pdf').locator('.ws-file-name').click(); await pick(page, 'Smart Conversion'); await expect(row(page, 'colour-test.pdf').locator('.qy, .ws-result')).toHaveCount(0); await expect(row(page, 'colour-test.pdf').locator('.ws-mark')).toHaveAttribute('data-status', 'idle'); await expect(row(page, 'sheet-test.xlsx').locator('.qy')).toHaveCount(1); await expect(page.getByRole('button', { name: 'ZIP (2)' })).toBeVisible();
  });

  test('one that can’t be opened doesn’t hold up the others, and stays out of the ZIP', async ({ page }) => {
    await page.goto('/'); await addFiles(page, [{ name: 'bad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 nonsense') }, sample('colour-test.pdf'), sample('sheet-test.xlsx')]); for (const n of ['bad.pdf', 'colour-test.pdf', 'sheet-test.xlsx']) await row(page, n).locator('select').selectOption('word');
    await page.locator('.ws-go').click(); await settled(page, ['bad.pdf', 'colour-test.pdf', 'sheet-test.xlsx']); await expect(row(page, 'bad.pdf').locator('.ws-mark')).toHaveAttribute('data-status', 'error'); await expect(row(page, 'bad.pdf').getByRole('button', { name: 'Try again' })).toBeVisible();
    await page.getByRole('button', { name: 'ZIP (2)' }).click(); await expect(page.locator('.qy-zip')).toContainText('Not in the ZIP: bad.pdf');
  });

  test('a file can be stopped and started again, and nothing of it is left behind', async ({ page }) => {
    // The converter waits for a sign, so the test decides when it is half-way.
    await page.addInitScript(() => { const w = window as unknown as { go: Promise<void>; free: () => void; runs: number }; w.runs = 0; w.go = new Promise((r) => { w.free = r; }); });
    await page.route(/\/src\/workspace\/office\/bookToWord\.ts(\?(?!real).*)?$/, (route) => route.fulfill({ contentType: 'text/javascript', body: 'import * as real from \'/src/workspace/office/bookToWord.ts?real\'; export const bookToWord = async (...a) => { window.runs += 1; await window.go; return real.bookToWord(...a); };' }));
    await page.goto('/'); await addFiles(page, [sample('sheet-test.xlsx'), sample('colour-test.pdf')]); for (const n of ['sheet-test.xlsx', 'colour-test.pdf']) await row(page, n).locator('select').selectOption('word');
    await page.locator('.ws-go').click(); await expect.poll(() => page.evaluate(() => (window as unknown as { runs: number }).runs)).toBe(1); await settled(page, ['colour-test.pdf']);
    await page.getByRole('button', { name: 'Stop sheet-test.xlsx' }).click(); await expect(row(page, 'sheet-test.xlsx').locator('.ws-mark')).toHaveAttribute('data-status', 'idle'); await expect(row(page, 'colour-test.pdf').locator('.ws-result')).toHaveCount(1);
    await page.evaluate(() => (window as unknown as { free: () => void }).free()); await page.waitForTimeout(1500); await expect(row(page, 'sheet-test.xlsx').locator('.ws-result, .qy')).toHaveCount(0); await expect(row(page, 'sheet-test.xlsx').locator('.ws-mark')).toHaveAttribute('data-status', 'idle');
    await page.locator('.ws-go').click(); await settled(page, ['sheet-test.xlsx']); await expect(row(page, 'sheet-test.xlsx').locator('.qy')).toHaveAttribute('data-quality', 'good');
  });
});

/* ---- side by side ---- */

test.describe('the original and the finished file side by side', () => {
  test('move, turn and grow together, and the keyboard is enough', async ({ page }) => {
    await convert(page, await mixed(SCAN())); const open = page.getByRole('button', { name: 'Compare' }); await open.focus(); await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Compare mixed.pdf with mixed.docx' }); await expect(dialog).toBeVisible(); const [left, right] = [dialog.locator('.rd-view').nth(0), dialog.locator('.rd-view').nth(1)];
    await expect(left.locator('.rd-page')).toHaveCount(4); await expect(right.locator('.rd-page')).toHaveCount(4); await expect(dialog.locator('.cm-side').nth(1).locator('h3')).toContainText('approximate preview'); await expect(dialog.locator('.cm-side').nth(0).locator('h3')).not.toContainText('approximate');
    await expect(left.locator('mark')).toHaveCount(2); await expect(left.locator('mark').first()).toContainText('This page is a picture');
    await dialog.getByRole('button', { name: 'Next page' }).click(); await dialog.getByRole('button', { name: 'Next page' }).click(); await expect(dialog.locator('output').first()).toHaveText('3 of 4');
    const top = (v: typeof left) => v.evaluate((el) => { const p = el.querySelectorAll<HTMLElement>('.rd-page')[2]; return Math.round(p.offsetTop - el.scrollTop); }); expect(Math.abs((await top(left)) - (await top(right)))).toBeLessThan(6);
    await left.evaluate((el) => { el.scrollTop = 0; }); await expect.poll(() => right.evaluate((el) => el.scrollTop)).toBeLessThan(20); await right.evaluate((el) => { el.scrollTop = el.scrollHeight; }); await expect.poll(() => left.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 4)).toBe(true);
    const wide = () => dialog.locator('.rd-page').evaluateAll((l) => l.map((p) => (p as HTMLElement).offsetWidth)); const was = await wide(); await dialog.getByRole('button', { name: 'Bigger' }).click(); await expect.poll(async () => (await wide()).every((w, i) => w > was[i])).toBe(true);
    // The two are different files: one is the PDF itself, the other is drawn from the Word file.
    await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0); await expect(open).toBeFocused();
  });

  for (const theme of ['dark', 'light']) test(`fit a phone, one at a time: ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 }); await page.addInitScript((t) => localStorage.setItem('mysms.theme', t), theme); await page.goto('/'); await addFiles(page, await broken(), 'word'); await go(page, 'Convert');
    await page.getByRole('button', { name: 'Report' }).click(); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await page.getByRole('button', { name: 'Compare' }).click(); const [left, right] = [page.locator('.cm-side').nth(0), page.locator('.cm-side').nth(1)];
    await expect(right).toBeVisible(); await expect(left).toBeHidden(); await page.locator('.cm-tabs').getByRole('button', { name: 'Original' }).click(); await expect(left).toBeVisible(); await expect(right).toBeHidden(); await expect(left.locator('mark').first()).toContainText('3 pictures not included');
    expect(await page.evaluate(() => [...document.querySelectorAll('.cm-tabs button, .rd-steps button, .rd-hide')].every((b) => { const r = b.getBoundingClientRect(); return r.right <= innerWidth && r.left >= 0 && r.height >= 38; }))).toBe(true);
  });
});

/* ---- what can't be converted, what is counted, and what leaves the device ---- */

const raw = (name: string, body: string, mimeType = 'application/pdf'): Input => ({ name, mimeType, buffer: Buffer.from(body, 'latin1') });
/** A PDF that only opens with a password, and one that says it holds a picture of four hundred million dots. */
const LOCKED = raw('locked.pdf', `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n4 0 obj<</Filter/Standard/V 1/R 2/O<${'11'.repeat(32)}>/U<${'22'.repeat(32)}>/P -4>>endobj\ntrailer<</Root 1 0 R/Encrypt 4 0 R/ID[<00><00>]>>\n%%EOF`);
const HUGE = raw('huge.pdf', '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n4 0 obj<</Type/XObject/Subtype/Image/Width 20000/Height 20000/ColorSpace/DeviceGray/BitsPerComponent 1/Length 0>>stream\n\nendstream endobj\ntrailer<</Root 1 0 R>>\n%%EOF');

test('locked, damaged and oversized files say what is wrong, and can be tried again', async ({ page }) => {
  const old = raw('locked.xlsx', '\u00d0\u00cf\u0011\u00e0 rest', sample('sheet-test.xlsx').mimeType); const half = { ...sample('sheet-test.xlsx'), name: 'half.xlsx' }; half.buffer = half.buffer.subarray(0, 900); const names = ['locked.pdf', 'huge.pdf', 'locked.xlsx', 'half.xlsx', 'colour-test.pdf'];
  await page.goto('/'); await addFiles(page, [LOCKED, HUGE, old, half, sample('colour-test.pdf')]); for (const n of names) await row(page, n).locator('select').selectOption('word'); await page.locator('.ws-go').click(); await settled(page, names);
  const says = (n: string) => row(page, n).locator('.ws-err'); await expect(says('locked.pdf')).toContainText('protected with a password'); await expect(says('huge.pdf')).toContainText('a picture that is too large to open safely here'); await expect(says('locked.xlsx')).toContainText('locked with a password'); await expect(says('half.xlsx')).toContainText('can’t be opened. It may be damaged.');
  await expect(row(page, 'colour-test.pdf').locator('.qy')).toHaveAttribute('data-quality', 'good'); await expect(page.locator('.ws-result')).toHaveCount(1);
  await row(page, 'half.xlsx').getByRole('button', { name: 'Try again' }).click(); await settled(page, names); await expect(says('half.xlsx')).toContainText('may be damaged'); await expect(page.locator('.ws-result')).toHaveCount(1);
});

/** The page takes the visitor for someone who is signed in. */
const asMember = (page: Page) => page.route('**/api/config', async (route) => { const res = await route.fetch(); await route.fulfill({ json: { ...(await res.json()), user: { email: 'someone@example.com', name: 'Someone', admin: false, paid: true, tier: 'max', saveTo: 'device' } } }); });

test('a file that had to be mended counts once, and one that was kept back not at all', async ({ page }) => {
  await asMember(page);
  const jobs = () => page.evaluate(() => { const k = Object.keys(localStorage).find((n) => n.startsWith('mysms.activity.')); return k ? (JSON.parse(localStorage.getItem(k)!) as { jobs: number }).jobs : 0; }); let spoil = false;
  const made = await tamper(page, (zip, n) => { if (spoil) zip.remove('word/document.xml'); else if (n === 1) return undraw(zip); }); await page.goto('/'); await addFiles(page, sample('sheet-test.xlsx'), 'word'); await go(page, 'Convert'); expect(made()).toBe(2); await expect.poll(jobs).toBe(1);
  spoil = true; await page.goto('/'); await addFiles(page, sample('sheet-test.xlsx'), 'word'); await page.locator('.ws-go').click(); await expect(page.locator('.ws-err')).toContainText('kept back'); expect(made()).toBe(4); await page.waitForTimeout(300); expect(await jobs()).toBe(1);
});

for (const what of ['an Excel file', 'a PDF with scans'] as const) for (const mode of ['Smart Conversion', 'Preserve Original', 'Fully Editable'] as const) test(`converting, checking and comparing ${what} sends nothing and logs nothing: ${mode}`, async ({ page }) => {
  const sent: string[] = []; const logged: string[] = []; page.on('request', (r) => { if (r.method() !== 'GET' || r.postData() || /invoice|notebook|delivery/i.test(decodeURIComponent(r.url()))) sent.push(`${r.method()} ${r.url()}`); }); page.on('console', (m) => { if (/invoice|notebook|delivery|folder/i.test(m.text())) logged.push(m.text()); });
  await convert(page, what === 'an Excel file' ? sample('sheet-test.xlsx') : await mixed(SCAN()), mode); await page.getByRole('button', { name: 'Compare' }).click(); await expect(page.locator('.cm-side').nth(1).locator('.rd-page').first()).toBeVisible();
  expect(sent).toEqual([]); expect(logged).toEqual([]);
});

test('words that a narrow column cuts off are shown as in the sheet, and not called missing', async ({ page }) => {
  const file = await workbook('narrow.xlsx', [{ name: 'Narrow', widths: [6, 20], rows: [['A name far too long for it', 'Next'], ['Short', 'Last']] }]); await convert(page, file, 'Preserve Original');
  await expect(card(page)).toHaveAttribute('data-quality', 'good'); await page.getByRole('button', { name: 'Report' }).click(); await expect(card(page)).toContainText('One piece of text is cut off by a narrow column, as in the sheet.');
  const doc = await again(page, 'Smart Conversion'); expect(doc.text).toContain('A name far too long for it');
});

test('a wide sheet without any print setup stays on one page, and the report says it was made smaller', async ({ page }) => {
  const file = await workbook('wide.xlsx', [{ name: 'Wide', widths: Array.from({ length: 12 }, () => 12), rows: [Array.from({ length: 12 }, (_, c) => `Col ${c + 1}`), Array.from({ length: 12 }, (_, c) => c + 1)] }]);
  const doc = await convert(page, file, 'Preserve Original'); expect(doc.drawings).toHaveLength(1); await expect(card(page)).toHaveAttribute('data-quality', 'good'); await page.getByRole('button', { name: 'Report' }).click(); await expect(card(page)).toContainText(/Made smaller \(\d\d%\) so that all columns fit on one page/);
});

test('a choice made while the preview arrives is not lost', async ({ page }) => {
  // The preview pushes the settings down. Held back here, so that it arrives between pressing and letting go.
  let arrive = () => {}; const gate = new Promise<void>((r) => { arrive = r; }); await page.setViewportSize({ width: 1280, height: 1400 });
  await page.route(/office\/readBook/, async (route) => { await gate; await route.continue(); });
  const file = await workbook('late.xlsx', [{ name: 'Late', rows: Array.from({ length: 12 }, (_, r) => [`Row ${r + 1}`, r + 1]) }]);
  await page.goto('/'); await addFiles(page, file, 'word'); const choice = page.getByRole('radio', { name: 'Preserve Original', exact: true }); await choice.waitFor();
  await expect.poll(async () => { const a = (await choice.boundingBox())!.y; await page.waitForTimeout(150); return (await choice.boundingBox())!.y - a; }).toBe(0);
  const box = (await choice.boundingBox())!; await page.mouse.move(box.x + 30, box.y + 15); await page.mouse.down(); arrive(); await page.waitForTimeout(600); expect((await choice.boundingBox())!.y).toBe(box.y);
  await page.mouse.up(); await expect(choice).toBeChecked(); await expect(page.locator('.ws-side').getByText('Row 12')).toBeVisible();
});

test('a PDF that the server made is checked here too', async ({ page }) => {
  const zip = new JSZip(); const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'; const P = 'http://schemas.openxmlformats.org/presentationml/2006/main'; const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  zip.file('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>${[1, 2].map((n) => `<Override PartName="/ppt/slides/slide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}</Types>`);
  const rels = (list: string[][]) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, to]) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${to}"/>`).join('')}</Relationships>`;
  zip.file('_rels/.rels', rels([['r1', 'officeDocument', 'ppt/presentation.xml']])); zip.file('ppt/presentation.xml', `<p:presentation xmlns:p="${P}" xmlns:r="${R}"><p:sldIdLst><p:sldId id="256" r:id="r1"/><p:sldId id="257" r:id="r2"/></p:sldIdLst></p:presentation>`); zip.file('ppt/_rels/presentation.xml.rels', rels([['r1', 'slide', 'slides/slide1.xml'], ['r2', 'slide', 'slides/slide2.xml']]));
  ['First slide', 'Second slide'].forEach((t, i) => zip.file(`ppt/slides/slide${i + 1}.xml`, `<p:sld xmlns:p="${P}" xmlns:a="${A}"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`));
  const file = { name: 'slides.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: await zip.generateAsync({ type: 'nodebuffer' }) };
  const answer = async (words: string[]) => { const doc = await PDFDocument.create(); const font = await doc.embedFont(StandardFonts.Helvetica); for (const w of words) doc.addPage([720, 540]).drawText(w, { x: 60, y: 300, size: 30, font }); return Buffer.from(await doc.save()); };
  await asMember(page); let body = await answer(['First slide', 'Second slide']); await page.route('**/convert-to-image', (route) => route.fulfill({ contentType: 'application/pdf', body }));
  const run = async () => { await page.goto('/'); await page.locator('main input[type=file]').first().setInputFiles(file); await page.locator('.ws-pick select').first().selectOption('pdf'); await page.locator('.ws-go').click(); await settled(page, ['slides.pptx']); };
  await run(); await expect(card(page)).toHaveAttribute('data-quality', 'good');
  body = await answer(['First slide']); await run(); await expect(card(page)).toHaveAttribute('data-quality', 'check'); await expect(card(page)).toContainText('Second slide');
  body = Buffer.from('%PDF-1.7 nothing'); await run(); await expect(page.locator('.ws-err')).toContainText('kept back'); await expect(page.locator('.ws-result')).toHaveCount(0);
});
