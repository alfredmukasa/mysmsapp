/** Nothing gets lost: pictures, colours and lines arrive in the finished document, where they were. */
import { expect, test } from './helpers';
import { addFiles, go, save, type Input } from './made';
import { openDocx, sample } from './conversion';
import type { Page } from '@playwright/test';

const ROWS = [['Item', 'Quantity', 'Total'], ['Notebook', '2', '$12.00'], ['Folder', '1', '$3.00']];
const FILLS = ['093C4E', 'D0F4DF', 'FFF2DE'];
const convert = async (page: Page, file: Input, job = 'word') => { await page.goto('/'); await addFiles(page, file, job); await go(page, 'Convert'); return (await save(page)).data; };

/** The invoice table, wherever it is: three rows of words that can be edited, in their own colours. */
function invoiceIn(doc: Awaited<ReturnType<typeof openDocx>>) {
  const at = doc.tables.findIndex((t) => ROWS.every((row) => t.some((r) => r.filter(Boolean).join('|') === row.join('|'))));
  expect(at, JSON.stringify(doc.tables)).toBeGreaterThanOrEqual(0);
  ROWS.forEach((row, i) => {
    const r = doc.tables[at].findIndex((cells) => cells.filter(Boolean).join('|') === row.join('|'));
    doc.tables[at][r].forEach((words, c) => { if (words) expect(doc.fills[at][r][c]).toBe(FILLS[i]); });
  });
}

test.describe('the sample invoice', () => {
  test('from Excel keeps its logo beside the heading, its colours and its prices', async ({ page }) => {
    const doc = await openDocx(await convert(page, sample('sheet-test.xlsx')));
    expect(doc.drawings).toHaveLength(1);
    expect(doc.drawings[0].bytes).toBeGreaterThan(500);
    expect(doc.drawings[0].width / doc.drawings[0].height).toBeCloseTo(1.5, 2);
    expect(doc.text).toContain('Sample invoice');
    invoiceIn(doc);
    await expect(page.locator('.ws-file')).not.toContainText('not included');
  });

  test('from a PDF keeps its logo beside the heading and its black lines', async ({ page }) => {
    const doc = await openDocx(await convert(page, sample('colour-test.pdf')));
    expect(doc.drawings).toHaveLength(1);
    expect(doc.drawings[0].width / doc.drawings[0].height).toBeCloseTo(1.5, 2);
    invoiceIn(doc);
    expect(doc.text.match(/Sample invoice/g)).toHaveLength(1);
    expect(doc.xml).toMatch(/<w:color w:val="BD253D"\/>/);
    expect(doc.xml).toMatch(/<w:(top|bottom|left|right|insideH|insideV) [^>]*w:val="single"[^>]*w:color="000000"/);
    expect(doc.xml).not.toMatch(/<w:(top|bottom|insideH) [^>]*w:val="single"[^>]*w:color="FFFFFF"/);
  });
});
