/**
 * Every tool that runs in the browser itself. The shared `test` also fails on a blocked script or
 * a call to another host, so against a built copy (E2E_BASE_URL) this proves the content policy
 * leaves the tools working and that files stay on the device.
 */
import fs from 'node:fs';
import path from 'node:path';
import { AlignmentType, Document, Footer, Packer, PageNumber, Paragraph, Table, TableCell, TableRow, TextRun } from 'docx';
import JSZip from 'jszip';
import type { Page } from '@playwright/test';
import { expect, fixture, test } from './helpers';
import { asPdf, insides, makePdf, openPdf, photo, spellings, wordXml } from './made';

const words = async (data: Buffer) => (await openPdf(data)).map((p) => p.text);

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

test('a Word document keeps its table, page numbers and words both ways', async ({ page }) => {
  const cell = (text: string, bold = false) => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text, bold })] })] });
  const doc = new Document({ sections: [{
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: ['Page ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES] })] })] }) },
    children: [
      new Paragraph({ heading: 'Heading1', children: [new TextRun('Service Agreement')] }),
      new Paragraph('Zoë and Łukasz agree to the prices in this table.'),
      new Table({ rows: [['Item', 'Price'], ['Paper', '₦450.00'], ['Ink', '€12.50']].map((r, i) => new TableRow({ children: r.map((t) => cell(t, i === 0)) })) }),
      new Paragraph({ pageBreakBefore: true, children: [new TextRun('Signed on the second page.')] }),
    ],
  }] });
  const pdf = await convert(page, { name: 'deal.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: await Packer.toBuffer(doc) }, 'pdf');
  expect(pdf.name).toBe('deal.pdf');
  const made = await words(pdf.buffer);
  expect(made).toHaveLength(2);
  expect(made[0]).toMatch(/Service Agreement.*Zoë and Łukasz.*Item.*Paper.*₦450\.00.*€12\.50.*Page 1 of 2/);
  expect(made[1]).toMatch(/Signed on the second page\..*Page 2 of 2/);

  const back = await convert(page, pdf, 'word');
  expect(back.name).toBe('deal.docx');
  const xml = await wordXml(back.buffer);
  expect(xml.match(/<w:tbl>/g)).toHaveLength(1);
  expect(xml.match(/<w:tr[ >]/g)).toHaveLength(3);
  for (const t of ['Service Agreement', 'Łukasz', '₦450.00', 'Signed on the second page.']) expect(xml).toContain(t);
});

test('a Word file made to do harm runs nothing and tells no one it was opened', async ({ page }) => {
  const evil = 'https://evil.example'; // the shared `test` fails on any call to another host
  const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:v="urn:schemas-microsoft-com:vml"';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const rels = (inside: string) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inside}</Relationships>`;
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', rels(`<Relationship Id="d" Type="${rel}/officeDocument" Target="word/document.xml"/>`));
  zip.file('word/_rels/document.xml.rels', rels(`<Relationship Id="s" Type="${rel}/styles" Target="styles.png"/><Relationship Id="js" Type="${rel}/hyperlink" Target="javascript:alert(1)" TargetMode="External"/><Relationship Id="c" Type="${rel}/aFChunk" Target="c.html"/>`));
  zip.file('word/c.html', `<img src="${evil}/chunk.png"><script>alert(1)</script>`);
  zip.file('word/styles.png', `<w:styles ${ns}><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:color w:val="000;background:url(${evil}/style.png)"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="a{} *{background:url(${evil}/rule.png)} b"><w:name w:val="x"/><w:pPr><w:jc w:val="left"/></w:pPr></w:style></w:styles>`);
  zip.file('word/document.xml', `<w:document ${ns}><w:body><w:p><w:r><w:rPr><w:highlight w:val="red;background:&#117;rl&#40;${evil}/run.png)"/></w:rPr><w:t>Ordinary words</w:t></w:r></w:p><w:p><w:hyperlink r:id="js"><w:r><w:t>press me</w:t></w:r></w:hyperlink></w:p><w:altChunk r:id="c"/><w:p><w:r><w:pict><v:shape style="width:50pt;height:50pt;background:url(${evil}/shape.png)"/></w:pict></w:r></w:p></w:body></w:document>`);
  page.on('dialog', () => { throw new Error('a script ran'); });
  const { buffer: data } = await convert(page, { name: 'invoice.docx', mimeType: '', buffer: await zip.generateAsync({ type: 'nodebuffer' }) }, 'pdf');
  expect(await words(data)).toEqual(['Ordinary words press me']);
  expect(await insides(data)).not.toMatch(/javascript|evil\.example/i);
});

test('PDFs are joined, and a page that is split off holds nothing of the others', async ({ page }) => {
  await page.goto('/');
  const files = page.locator('main input[type=file]').first();
  await files.setInputFiles([await makePdf('one.pdf', ['Alpha 1', 'Alpha 2']), await makePdf('two.pdf', ['Beta 1'])]);
  await page.getByRole('button', { name: 'Merge 2 PDFs' }).click();
  const merged = page.waitForEvent('download');
  await page.locator('.ws-group .ws-result').click();
  expect(await words(fs.readFileSync(await (await merged).path()))).toEqual(['Alpha 1', 'Alpha 2', 'Beta 1']);

  await page.goto('/');
  await files.setInputFiles(await makePdf('plan.pdf', ['First', ['HIDDENWORD', 'HIDDENANSWER'], ['Third', 'kept']]));
  await page.locator('.ws-pick select').selectOption('split');
  const pages = page.locator('.ws-side .ws-settings input').first();
  await pages.fill('9');
  await page.locator('.ws-go').first().click();
  await expect(page.locator('.ws-file')).toContainText('There is no page 9. This PDF has 3 pages.');
  await pages.fill('3');
  await page.locator('.ws-go').first().click();
  const third = page.waitForEvent('download');
  await page.locator('.ws-file .ws-result').click();
  const data = fs.readFileSync(await (await third).path());
  expect(await words(data)).toEqual(['Third']);
  const stored = await insides(data);
  for (const s of [...spellings('HIDDENWORD'), ...spellings('HIDDENANSWER')]) expect(stored).not.toContain(s);
  expect(spellings('kept').some((s) => stored.includes(s))).toBe(true);
});

test('the words of a scanned PDF are read, and a locked one is explained', async ({ page }) => {
  await page.goto('/');
  const scan = await photo(page, 1100, 1100, 'Invoice number 4821');
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.addPage([500, 500]).drawImage(await doc.embedJpg(scan), { x: 0, y: 0, width: 500, height: 500 });
  expect((await convert(page, asPdf('scan.pdf', await doc.save()), 'txt')).text).toMatch(/Invoice number 4821/);
  await expect(page.locator('.ws-file')).toContainText('scans');
  await page.goto('/');
  await page.locator('main input[type=file]').first().setInputFiles(path.join(import.meta.dirname, 'fixtures', 'locked.pdf'));
  await page.locator('.ws-pick select').selectOption('word');
  await page.locator('.ws-go').first().click();
  await expect(page.locator('.ws-file')).toContainText('protected with a password');
});
