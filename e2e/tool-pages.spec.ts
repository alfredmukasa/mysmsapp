/**
 * Every tool with a page of its own, used the way a person would, then the file it made is opened
 * and checked. The shared `test` also fails on any error or call to another host.
 */
import path from 'node:path';
import jsQR from 'jsqr';
import JSZip from 'jszip';
import { AlignmentType, Document, Footer, Packer, PageNumber, Paragraph, Table, TableCell, TableRow, TextRun } from 'docx';
import { expect, test } from './helpers';
import { asPdf, asPhoto, choose, insides, makePdf, openPdf, openTool, photo, pictureInfo, run, save, spellings, wordXml, zipNames } from './made';

const sample = (name: string) => path.join(import.meta.dirname, 'fixtures', name);
const words = async (data: Buffer) => (await openPdf(data)).map((p) => p.text);

test.describe('PDF', () => {
  test('files are joined in the order chosen', async ({ page }) => {
    await openTool(page, 'merge-pdf', [await makePdf('one.pdf', ['Alpha 1', 'Alpha 2']), await makePdf('two.pdf', ['Beta 1'])]);
    await expect(page.locator('.tl-files li')).toHaveCount(2);
    await page.getByRole('button', { name: 'Move two.pdf up' }).click();
    await run(page, 'Merge 2 PDFs');
    const { name, data } = await save(page);
    expect(name).toBe('merged.pdf');
    expect(await words(data)).toEqual(['Beta 1', 'Alpha 1', 'Alpha 2']);
  });

  test('a PDF is split by ranges, and a page that is not there is explained', async ({ page }) => {
    await openTool(page, 'split-pdf', await makePdf('book.pdf', ['P1', 'P2', 'P3', 'P4', 'P5']));
    await choose(page, 'Page ranges');
    await expect(page.getByRole('button', { name: 'Split', exact: true })).toBeDisabled();
    await page.getByRole('textbox', { name: 'Pages' }).fill('1-2, 9');
    await page.getByRole('button', { name: 'Split', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('There is no page 9. This PDF has 5 pages.');
    await page.getByRole('textbox', { name: 'Pages' }).fill('1-2, 5');
    await run(page, 'Split');
    const first = await save(page);
    expect(first.name).toBe('book - pages 1-2.pdf');
    expect(await words(first.data)).toEqual(['P1', 'P2']);
    expect(await words((await save(page, page.locator('.tl-done .ws-result').nth(1))).data)).toEqual(['P5']);
    const all = await save(page, page.getByRole('button', { name: /as a ZIP/ }));
    expect(await zipNames(all.data)).toEqual(['book - pages 1-2.pdf', 'book - page 5.pdf']);
  });

  test('pages can be moved, turned and removed, and a removed page is really gone', async ({ page }) => {
    await openTool(page, 'arrange-pdf', await makePdf('plan.pdf', ['First', ['HIDDENWORD', 'HIDDENANSWER'], ['Third', 'kept'], 'Fourth']));
    await expect(page.locator('.tl-pages li')).toHaveCount(4);
    await expect(page.locator('.tl-thumb img')).toHaveCount(4);
    await expect(page.getByRole('button', { name: 'Save PDF' })).toBeDisabled();
    await page.getByRole('button', { name: 'Remove page 2' }).click();
    await page.getByRole('button', { name: 'Turn page 3' }).click();
    await page.getByRole('button', { name: 'Move page 4 earlier' }).click();
    await page.getByRole('button', { name: 'Remove page 1' }).click();
    await page.getByRole('button', { name: 'Undo' }).click();
    await run(page, 'Save PDF');
    const { data } = await save(page);
    expect((await openPdf(data)).map((p) => [p.text, p.turn])).toEqual([['First', 0], ['Fourth', 0], ['Third', 90]]);
    const stored = await insides(data);
    for (const s of [...spellings('HIDDENWORD'), ...spellings('HIDDENANSWER')]) expect(stored).not.toContain(s);
    expect(spellings('kept').some((s) => stored.includes(s))).toBe(true);
  });

  test('a page can be dragged to a new place', async ({ page }) => {
    await openTool(page, 'arrange-pdf', await makePdf('drag.pdf', ['One', 'Two', 'Three']));
    const cards = page.locator('.tl-pages li');
    await expect(cards).toHaveCount(3);
    await cards.nth(0).dragTo(cards.nth(2));
    await expect(cards.locator('.tl-num')).toHaveText(['2', '3', '1']);
    await run(page, 'Save PDF');
    expect(await words((await save(page)).data)).toEqual(['Two', 'Three', 'One']);
  });

  test('photos inside a PDF shrink and the words stay words', async ({ page }) => {
    await page.goto('/tools');
    const big = await makePdf('photos.pdf', ['Holiday page'], await photo(page, 2600, 2600));
    await openTool(page, 'compress-pdf', big);
    await run(page, 'Compress');
    const small = await save(page);
    expect(small.name).toBe('photos-small.pdf');
    expect(small.data.length).toBeLessThan(big.buffer.length * 0.5);
    expect(await words(small.data)).toEqual(['Holiday page']);
    await choose(page, 'Under a size');
    await page.getByLabel('Largest size, in MB').fill('0.2');
    await run(page, 'Compress');
    expect((await save(page)).data.length).toBeLessThanOrEqual(0.2 * 1024 * 1024);
    await page.getByLabel('Largest size, in MB').fill('0.01');
    await run(page, 'Compress');
    await expect(page.locator('.tl-note')).toContainText('is the smallest it can go');
  });

  test('only the chosen pages are turned', async ({ page }) => {
    await openTool(page, 'rotate-pdf', await makePdf('turn.pdf', ['A', 'B', 'C']));
    await choose(page, 'Only some');
    await page.getByPlaceholder('2, 5-7').fill('2');
    await run(page, 'Rotate');
    expect((await openPdf((await save(page)).data)).map((p) => p.turn)).toEqual([0, 90, 0]);
  });

  test('page numbers can skip the cover', async ({ page }) => {
    await openTool(page, 'number-pdf', await makePdf('report.pdf', ['Cover', 'Body', 'End']));
    await page.getByLabel('Looks like').selectOption('pageof');
    await page.getByText('Leave the first page without a number').click();
    await run(page, 'Add numbers');
    expect(await words((await save(page)).data)).toEqual(['Cover', 'Body Page 1 of 2', 'End Page 2 of 2']);
  });

  test('Bates numbers run on across a set of files, with a list for Excel', async ({ page }) => {
    await openTool(page, 'bates-numbers', [await makePdf('=letter.pdf', ['L1', 'L2']), await makePdf('memo.pdf', ['M1'])]);
    await page.getByLabel('Letters in front').fill('SMITH-<');
    await expect(page.locator('.tl-why')).toContainText('Use only letters');
    await page.getByLabel('Letters in front').fill('SMITH-');
    await page.getByLabel('Start at').fill('98');
    await expect(page.locator('.tl-hint', { hasText: 'SMITH-000100' })).toBeVisible();
    await run(page, 'Add numbers');
    const files = page.locator('.tl-done .ws-result');
    await expect(files).toHaveCount(3);
    expect(await words((await save(page, files.nth(0))).data)).toEqual(['L1 SMITH-000098', 'L2 SMITH-000099']);
    const memo = await save(page, files.nth(1));
    expect(memo.name).toBe('SMITH-000100 memo.pdf');
    expect(await words(memo.data)).toEqual(['M1 SMITH-000100']);
    const list = (await save(page, files.nth(2))).data.toString('utf8');
    expect(list).toContain(`"'=letter.pdf","SMITH-000098","SMITH-000099","2"`); // never a formula
  });

  test('a watermark is on every page, in any alphabet', async ({ page }) => {
    await openTool(page, 'watermark-pdf', await makePdf('deal.pdf', ['One', 'Two']));
    await page.getByRole('button', { name: 'DRAFT' }).click();
    await run(page, 'Add watermark');
    expect(await words((await save(page)).data)).toEqual(['One DRAFT', 'Two DRAFT']);
    await page.getByLabel('Words').fill('سري 机密');
    await run(page, 'Add watermark');
    expect(await words((await save(page)).data)).toEqual(['One', 'Two']); // drawn as a picture
  });

  test('words are taken from a PDF, and read from the picture when it is a scan', async ({ page }) => {
    await page.goto('/tools');
    const scan = await photo(page, 1100, 1100, 'Invoice number 4821');
    await openTool(page, 'pdf-to-text', await makePdf('typed.pdf', ['Real words here']));
    await run(page, 'Get the text');
    await expect(page.locator('.ws-text')).toHaveValue('Real words here');
    const { PDFDocument } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    doc.addPage([500, 500]).drawImage(await doc.embedJpg(scan), { x: 0, y: 0, width: 500, height: 500 });
    await openTool(page, 'pdf-to-text', asPdf('scan.pdf', await doc.save()));
    await page.getByRole('button', { name: 'Get the text' }).click();
    await expect(page.locator('.ws-text')).toHaveValue(/Invoice number 4821/, { timeout: 60_000 });
    await expect(page.locator('.tl-note')).toContainText('was a scan');
  });

  test('a locked PDF and a wrong file are refused in plain words', async ({ page }) => {
    await openTool(page, 'merge-pdf', sample('locked.pdf'));
    await expect(page.locator('.tl-bad')).toContainText('protected with a password');
    await page.goto('/tools/split-pdf');
    await page.locator('main input[type=file]').first().setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect(page.getByRole('alert')).toContainText('notes.txt can’t be used here');
  });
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
  await openTool(page, 'word-to-pdf', { name: 'deal.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: await Packer.toBuffer(doc) });
  await run(page, 'Convert to PDF');
  const pdf = await save(page);
  expect(pdf.name).toBe('deal.pdf');
  const made = await words(pdf.data);
  expect(made).toHaveLength(2);
  expect(made[0]).toMatch(/Service Agreement.*Zoë and Łukasz.*Item.*Paper.*₦450\.00.*€12\.50.*Page 1 of 2/);
  expect(made[1]).toMatch(/Signed on the second page\..*Page 2 of 2/);

  await openTool(page, 'pdf-to-word', asPdf('deal.pdf', pdf.data));
  await run(page, 'Convert to Word');
  const back = await save(page);
  expect(back.name).toBe('deal.docx');
  const xml = await wordXml(back.data);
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
  await openTool(page, 'word-to-pdf', { name: 'invoice.docx', mimeType: '', buffer: await zip.generateAsync({ type: 'nodebuffer' }) });
  await run(page, 'Convert to PDF');
  const { data } = await save(page);
  expect(await words(data)).toEqual(['Ordinary words press me']);
  expect(await insides(data)).not.toMatch(/javascript|evil\.example/i);
});

test.describe('pictures', () => {
  test('a picture is resized to a ready size, a print size and a percent', async ({ page }) => {
    await page.goto('/tools');
    await openTool(page, 'resize-picture', asPhoto('beach.jpg', await photo(page, 1600, 1000)));
    await expect(page.locator('.tl-why')).toContainText('Type a width or a height');
    await page.getByLabel('Ready sizes').selectOption('square');
    await run(page, 'Resize');
    expect(pictureInfo((await save(page)).data)).toMatchObject({ width: 1080, height: 1080 });
    await expect(page.locator('.tl-note')).toContainText('may look soft'); // 1000 became 1080
    await choose(page, 'Print size');
    await page.getByRole('combobox', { name: 'Paper' }).selectOption('4x6');
    await run(page, 'Resize');
    expect(pictureInfo((await save(page)).data)).toEqual({ width: 1800, height: 1200, dpi: 300 });
    await choose(page, 'Percent');
    await expect(page.locator('.tl-hint', { hasText: 'becomes' })).toContainText('800 × 500');
    await run(page, 'Resize');
    const half = await save(page);
    expect(half.name).toBe('beach-resized.jpg');
    expect(pictureInfo(half.data)).toMatchObject({ width: 800, height: 500 });
  });

  test('a picture is cropped by dragging, by keyboard and by typing', async ({ page }) => {
    await page.goto('/tools');
    await openTool(page, 'crop-picture', asPhoto('beach.jpg', await photo(page, 1200, 800)));
    await expect(page.getByText('of 1200 × 800')).toBeVisible();
    await choose(page, 'Square');
    const [w, h, x] = ['Width', 'Height', 'From the left'].map((l) => page.getByLabel(l));
    await expect(w).toHaveValue('800'); await expect(h).toHaveValue('800'); await expect(x).toHaveValue('200');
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
    await run(page, 'Crop');
    expect(pictureInfo((await save(page)).data)).toMatchObject({ width: 300, height: 150 });
  });

  test('a photo fits under a size limit', async ({ page }) => {
    await page.goto('/tools');
    const big = await photo(page, 2400, 1800);
    await openTool(page, 'compress-picture', asPhoto('id.jpg', big));
    await choose(page, 'Under a size');
    await page.getByRole('button', { name: '100 KB' }).click();
    await run(page, 'Compress');
    const { data } = await save(page);
    expect(data.length).toBeLessThanOrEqual(100 * 1024);
    expect(data.length).toBeGreaterThan(50 * 1024); // uses the room it has
  });

  test('an iPhone photo becomes a JPG, and a two-page scan becomes a PDF', async ({ page }) => {
    await openTool(page, 'convert-picture', sample('iphone.heic'));
    await expect(page.locator('.tl-files small').first()).toContainText('320 × 240');
    await run(page, 'Convert to JPG');
    const jpg = await save(page);
    expect(jpg.name).toBe('iphone.jpg');
    expect(pictureInfo(jpg.data)).toMatchObject({ width: 320, height: 240 });
    await openTool(page, 'picture-to-pdf', sample('scan.tiff'));
    await run(page, 'Make a PDF');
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
    await page.goto('/tools');
    await openTool(page, 'convert-picture', asPhoto('beach.jpg', await photo(page, 300, 200)));
    await choose(page, 'WebP');
    await page.getByRole('button', { name: 'Convert to WebP' }).click();
    await expect(page.getByRole('alert')).toContainText('Choose JPG or PNG');
    await openTool(page, 'rotate-picture', { name: 'dot.webp', mimeType: 'image/webp', buffer: Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAgA0JaQAA3AA/vuUAAA=', 'base64') });
    await run(page, 'Rotate');
    const { name, data } = await save(page);
    expect(name).toBe('dot-rotated.png');
    expect(pictureInfo(data)).toMatchObject({ width: 1, height: 1 });
  });

  test('pictures are turned, and their words read', async ({ page }) => {
    await page.goto('/tools');
    const sign = await photo(page, 1000, 400, 'Open every Sunday');
    await openTool(page, 'rotate-picture', asPhoto('sign.jpg', sign));
    await run(page, 'Rotate');
    expect(pictureInfo((await save(page)).data)).toMatchObject({ width: 400, height: 1000 });
    await openTool(page, 'picture-to-text', asPhoto('sign.jpg', sign));
    await page.getByRole('button', { name: 'Read the words' }).click();
    await expect(page.locator('.ws-text')).toHaveValue(/open every sunday/i, { timeout: 60_000 });
  });
});

test('a QR code can be scanned', async ({ page }) => {
  await page.goto('/tools/qr-code');
  const scan = async () => {
    const got = await page.evaluate(async () => {
      const img = document.querySelector<HTMLImageElement>('.tl-code img')!; await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight }); const g = c.getContext('2d')!; g.drawImage(img, 0, 0);
      return { width: c.width, data: Array.from(g.getImageData(0, 0, c.width, c.height).data) };
    });
    return { width: got.width, words: jsQR(new Uint8ClampedArray(got.data), got.width, got.width)?.data };
  };
  await choose(page, 'Small');
  await page.getByLabel('Web address').fill('example.com/menu');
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
  await page.goto('/tools/web');
  await choose(page, 'Email');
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
  await expect(page.locator('.ff', { has: page.getByLabel('Website') })).toContainText('https://www.example.com');
});

test('the preview slides in, turns to a page by its number, hides, and comes back where it was', async ({ page }) => {
  const file = await makePdf('long.pdf', Array.from({ length: 12 }, (_, i) => `Chapter ${i + 1}`));
  for (const path of ['/', '/tools/split-pdf']) {
    await page.goto(path);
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
  }
});

test('a chosen file shows the tools that fit it, and goes along to the one that is picked', async ({ page }) => {
  await page.goto('/tools');
  await page.locator('main input[type=file]').first().setInputFiles(await makePdf('plan.pdf', ['One', 'Two']));
  const fits = page.locator('.tl-can'); // opens by itself
  await expect(fits.getByRole('button', { name: 'What do you want to do with this PDF?' })).toHaveAttribute('aria-expanded', 'true');
  await expect(fits.getByRole('link', { name: /PDF to Word/ })).toBeVisible();
  await expect(fits.getByRole('link', { name: /Resize picture/ })).toHaveCount(0);
  await fits.getByRole('link', { name: /Split PDF/ }).click();
  await expect(page).toHaveURL('/tools/split-pdf');
  await expect(page.locator('.tl-files li')).toContainText('plan.pdf');
  await page.getByRole('button', { name: 'Do more with this PDF' }).click();
  await page.getByRole('navigation', { name: 'More tools for this file' }).getByRole('link', { name: /Rotate PDF/ }).click();
  await expect(page).toHaveURL('/tools/rotate-pdf');
  await expect(page.locator('.tl-files li')).toHaveCount(1);
  await run(page, 'Rotate');
  expect((await openPdf((await save(page)).data)).map((p) => [p.text, p.turn])).toEqual([['One', 90], ['Two', 90]]);
  // Convert offers them too.
  await page.goto('/');
  await page.locator('main input[type=file]').first().setInputFiles(await makePdf('plan.pdf', ['One']));
  await page.getByRole('button', { name: 'More you can do with this PDF' }).click();
  await page.getByRole('navigation', { name: 'More tools for this file' }).getByRole('link', { name: /Compress PDF/ }).click();
  await expect(page.locator('.tl-files li')).toContainText('plan.pdf');
});

test('the tools are in a drop-down inside the box, and can be found by typing what you need', async ({ page }) => {
  await page.goto('/tools');
  const open = page.locator('.ws-drop').getByRole('button', { name: 'What do you want to do?' });
  const list = page.locator('.ws-drop .tp-kinds a');
  await expect(open).toHaveAttribute('aria-expanded', 'false');
  await expect(list).toHaveCount(0);
  await open.click();
  await expect(list).toHaveCount(19);
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(open).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByRole('searchbox', { name: 'Search the tools' }).fill('delete pages');
  await expect(list).toHaveCount(1);
  await page.getByRole('link', { name: /Arrange pages/ }).click();
  await expect(page).toHaveURL('/tools/arrange-pdf');
  await expect(page).toHaveTitle('Arrange pages | My SMS App');
  await page.goto('/merge-pdfs'); // an address from the first version of the site
  await expect(page).toHaveURL('/tools/merge-pdf');
});
