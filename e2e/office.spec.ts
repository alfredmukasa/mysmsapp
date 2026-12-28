/** Excel, Word tables, CSV and emails, all converted on the person's own device. */
import type { Page } from '@playwright/test';
import JSZip from 'jszip';
import { expect, test } from './helpers';
import { addFiles, choose, go, insides, makePdf, openPdf, save, wordXml, zipNames, type Input } from './made';
import { PIXELS, eml, excel, msg, openExcel, word } from './office';

const csv = (name: string, text: string | Buffer): Input => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
const notes = (page: Page) => page.locator('.tl-note');
const outputs = (page: Page) => page.locator('.ws-result > span');
const start = async (page: Page, file: Input, job: string) => { await page.goto('/'); await addFiles(page, file, job); };
const words = (xml: string) => [...xml.matchAll(/<w:t[ >][^<]*|<\/w:p>/g)].map((m) => (m[0] === '</w:p>' ? '\n' : m[0].replace(/^<w:t[^>]*>/, ''))).join('');

test.describe('Excel', () => {
  test('becomes a PDF with its colours, dates, money and joined cells, and headings on every page', async ({ page }) => {
    await start(page, await excel('sales.xlsx', { rows: 120 }), 'pdf');
    await choose(page, 'A4');
    await go(page, 'Convert');
    const { name, data } = await save(page);
    expect(name).toBe('sales.pdf');
    const pages = await openPdf(data);
    expect(pages.length).toBeGreaterThan(3);
    expect(pages[0]).toMatchObject({ width: 595, height: 842 });
    expect(pages[0].text).toContain('Sales report 2026');
    for (const said of ['00417', 'Zoë & Sons', '2026-01-04', '-$1,234.50', '$98,765.43', '12.50%']) expect(pages[0].text).toContain(said);
    expect(pages[1].text).toContain('Sales report 2026'); // the rows Excel repeats when it prints
    expect(pages[1].text).toContain('Customer');
    const all = pages.map((p) => p.text).join(' ');
    expect(all.match(/00417/g)).toHaveLength(120); // no row is lost or doubled where a page ends
    expect(all).toContain('$96,296.43');
    expect(all).toContain('<b>x</b>'); // shown as words, never as a web page
    expect(all).not.toContain('SECRET');
    expect(/0?\.12156\d* 0?\.43529\d* 0?\.92156\d* rg/.test(await insides(data))).toBe(true); // the colour of the title, from the theme
    for (const said of [/One hidden sheet was left out/, /1 chart is not included/, /One formula has no saved answer/]) await expect(notes(page).filter({ hasText: said })).toHaveCount(1);
  });

  test('becomes a Word file with real tables, and CSV files that keep every code', async ({ page }) => {
    await start(page, await excel(), 'word');
    await go(page, 'Convert');
    const made = await save(page);
    expect(made.name).toBe('sales.docx');
    const xml = await wordXml(made.data);
    expect(xml.match(/<w:tbl>/g)).toHaveLength(2);
    expect(xml).toContain('<w:tblHeader/>'); expect(xml).toContain('w:fill="1F6FEB"'); expect(xml).toMatch(/<w:gridSpan w:val="5"\/>/);
    for (const said of ['00417', 'Müller GmbH', '-$1,234.50', '2026-01-04']) expect(xml).toContain(said);
    expect(words(xml)).toContain('Notes');

    await page.locator('.ws-pick select').selectOption('csv');
    await go(page, 'Convert');
    await expect(outputs(page)).toHaveText(['sales-Sales.csv', 'sales-Notes.csv']);
    const shown = (await save(page)).data;
    expect([...shown.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(shown.toString()).toContain('00417,Zoë & Sons,2026-01-04,"-$1,234.50",12.50%\r\n');
    await expect(notes(page).filter({ hasText: 'Some cells start with =' })).toHaveCount(1);
    await choose(page, 'Semicolon'); await choose(page, 'Full value');
    await go(page, 'Convert');
    expect((await save(page)).data.toString()).toContain('00417;Zoë & Sons;2026-01-04;-1234.5;0.125\r\n');
  });

  test('a very wide sheet is turned sideways or cut into parts, never cut off', async ({ page }) => {
    const wide = (n: number) => csv('wide.csv', [Array.from({ length: n }, (_, i) => `Column ${i + 1}`), ...Array.from({ length: 4 }, (_, r) => Array.from({ length: n }, (_, i) => `v${r}x${i}`))].map((r) => r.join(',')).join('\n'));
    await start(page, wide(16), 'pdf');
    await go(page, 'Convert');
    const [side] = await openPdf((await save(page)).data);
    expect(side.width).toBeGreaterThan(side.height);
    for (let i = 0; i < 16; i += 1) expect(side.text).toContain(`v3x${i}`);
    await page.getByRole('button', { name: 'Clear' }).click();
    await page.locator('main input[type=file]').first().setInputFiles(wide(60));
    await page.locator('.ws-pick select').selectOption('pdf');
    await go(page, 'Convert');
    const parts = await openPdf((await save(page)).data);
    expect(parts.length).toBeGreaterThan(1);
    for (let i = 0; i < 60; i += 1) expect(parts.map((p) => p.text).join(' ')).toContain(`v3x${i}`);
    await expect(notes(page).filter({ hasText: 'cut into parts' })).toHaveCount(1);
  });

  test('damaged, locked and disguised files are explained in plain words', async ({ page }) => {
    await page.goto('/');
    await addFiles(page, [
      { name: 'locked.xlsx', mimeType: '', buffer: Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(600)]) },
      { name: 'broken.xlsx', mimeType: '', buffer: Buffer.from('not a workbook') }, csv('empty.csv', ''), csv('odd.csv', Buffer.from([0x41, 0, 0x42, 0, 0, 1])),
      { name: 'nothing.eml', mimeType: '', buffer: Buffer.from('hello there') }, { name: 'broken.msg', mimeType: '', buffer: Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(900)]) },
    ]);
    for (const s of await page.locator('.ws-pick select').all()) await s.selectOption('pdf');
    await page.locator('.ws-go').click();
    await expect(page.locator('.ws-mark[data-status=error]')).toHaveCount(6, { timeout: 60_000 });
    const why = async (name: string, says: RegExp) => expect(page.locator('.ws-file').filter({ hasText: name }).locator('.ws-err')).toHaveText(says);
    await why('locked.xlsx', /locked with a password/); await why('broken.xlsx', /can’t be opened/); await why('empty.csv', /empty/); await why('odd.csv', /not a CSV/);
    await why('nothing.eml', /not an email/); await why('broken.msg', /can’t be read|not an email/);
  });
});

test.describe('CSV', () => {
  test('becomes Excel with real numbers and dates, and codes that never change', async ({ page }) => {
    await start(page, csv('list.csv', 'Code,Name,Price,Date,Phone,Card,When\n00123,"Desk, large","$1,250.00",31/01/2026,+14165550100,4111111111111111,03/04/2026\n00124,"Say ""hi""",(99.50),02/02/2026,0044,1234567890123456,04/05/2026\nE12,=2+5,5%,2026,1-2,1e5,\n'), 'excel');
    await go(page, 'Convert');
    const { name, data } = await save(page);
    expect(name).toBe('list.xlsx');
    const { cells: [c], sheets: [xml] } = await openExcel(data);
    expect([c.A2, c.B2, c.C2, c.D2, c.E2, c.F2]).toEqual(['00123', 'Desk, large', 1250, 46053, '+14165550100', '4111111111111111']);
    expect([c.B3, c.C3, c.D3, c.E3, c.F3]).toEqual(['Say "hi"', -99.5, 46055, '0044', '1234567890123456']);
    expect([c.G2, c.G3]).toEqual(['03/04/2026', '04/05/2026']); // nobody can tell which part is the month
    expect([c.A4, c.B4, c.C4, c.D4, c.E4, c.F4]).toEqual(['E12', '=2+5', 0.05, 2026, '1-2', '1e5']);
    expect(xml).not.toContain('<f'); // words that look like a formula stay words
    expect(xml).toContain('state="frozen"');
  });

  test('from other countries and older programs opens too', async ({ page }) => {
    await start(page, csv('haus.csv', Buffer.from('Stra\xdfe;Betrag;Tag\r\nM\xfcllerweg;1.234,56;31.01.2026\r\nAm Hof;-7,50;01.02.2026\r\n', 'latin1')), 'excel');
    await expect(page.locator('.pv')).toContainText('Müllerweg');
    await go(page, 'Convert');
    const { cells: [c] } = await openExcel((await save(page)).data);
    expect(c).toMatchObject({ A1: 'Straße', A2: 'Müllerweg', B2: 1234.56, C2: 46053, B3: -7.5, C3: 46054 });
  });
});

test.describe('Word', () => {
  test('gives its tables to Excel, or everything, or just its text', async ({ page }) => {
    await start(page, await word(), 'excel');
    await go(page, 'Convert');
    const first = await openExcel((await save(page)).data);
    expect(first.names).toEqual(['Prices']);
    expect(first.cells[0]).toEqual({ A1: 'Item', C1: 'Price', D1: 'Ordered', A2: 'A-1', B2: 'Desk', C2: 1250, D2: 46053, A3: 'A-2', B3: 'Chair', C3: 99.5, D3: 46055, A4: '007', B4: 'Lamp', C4: 0.12, D4: '+1 416 555 0100' });
    expect(first.sheets[0]).toContain('<mergeCell ref="A1:B1"/>');
    // The tables can be checked beside the files before anyone downloads them.
    await expect(page.getByRole('region', { name: 'Table: Prices' })).toContainText('Chair');
    await choose(page, 'Everything');
    await go(page, 'Convert');
    const all = await openExcel((await save(page)).data);
    expect(Object.values(all.cells[0])).toEqual(expect.arrayContaining(['Offer', 'Thank you for asking.', 'Desk', 'The end']));
    await page.locator('.ws-pick select').selectOption('txt');
    await go(page, 'Convert');
    expect((await save(page)).data.toString()).toContain('Thank you for asking.');
    await page.getByRole('button', { name: 'Clear' }).click();
    await page.locator('main input[type=file]').first().setInputFiles(await word('letter.docx', false));
    await page.locator('.ws-pick select').selectOption('excel');
    await go(page, 'Convert');
    await expect(notes(page).filter({ hasText: 'No tables were found' })).toHaveCount(1);
  });
});

test('a table in a PDF becomes Excel, joined again where a page cut it', async ({ page }) => {
  await start(page, await excel('sales.xlsx', { rows: 90 }), 'pdf');
  await go(page, 'Convert');
  const pdf = (await save(page)).data;
  await page.getByRole('button', { name: 'Clear' }).click();
  await page.locator('main input[type=file]').first().setInputFiles({ name: 'report.pdf', mimeType: 'application/pdf', buffer: pdf });
  await page.locator('.ws-pick select').selectOption('excel');
  await go(page, 'Convert');
  const { cells } = await openExcel((await save(page)).data);
  const flat = Object.values(cells[0]);
  expect(flat.filter((v) => v === '00417')).toHaveLength(90);
  expect(flat.filter((v) => v === 'Customer')).toHaveLength(1);
  expect(flat.filter((v) => v === -1234.5)).toHaveLength(45);
  await expect(notes(page).filter({ hasText: 'Check the figures' })).toHaveCount(1);
  await expect(page.locator('.sv-scroll')).toContainText('00417');
  // Without a table there is nothing to put in Excel, and it says so.
  await page.getByRole('button', { name: 'Clear' }).click();
  await page.locator('main input[type=file]').first().setInputFiles(await makePdf('plain.pdf', ['Only words']));
  await page.locator('.ws-pick select').selectOption('excel');
  await page.locator('.ws-go').click();
  await expect(page.locator('.ws-err')).toContainText('No tables were found');
});

const HOSTILE = `<html><head><title>x</title><link rel=stylesheet href="https://spy.example/a.css"><style>@import url(https://spy.example/b.css); @font-face{font-family:q;src:url(https://spy.example/f.woff)} body{font-family:Georgia;color:#123456;background:url(https://spy.example/c.png)} .big{font-size:22px;background-image:image-set(url(https://spy.example/d.png) 1x)} :host{display:none!important} .cover{position:fixed;inset:0} @media (prefers-color-scheme:dark){p{color:#fff}} @media (max-width:500px){.big{display:none}} td{border:1px solid #888}</style></head>
<body background="https://spy.example/e.png" onload="window.hacked=1"><div style="display:none">HIDDEN-PREHEADER</div>
<p class="big">Dear <b>Sam</b>,</p><p style="background:url('https://spy.example/g.png');width:300px">The offer is <i>final</i>. See <a href="https://example.com/offer">the offer</a> or <a href="javascript:window.hacked=2">click</a>.</p>
<script>window.hacked=3</script><img src=x onerror="window.hacked=4"><svg onload="window.hacked=5"><image href="https://spy.example/h.png"/></svg><iframe src="https://spy.example/i.html"></iframe><video poster="https://spy.example/j.png" src="https://spy.example/k.mp4"></video><object data="https://spy.example/l"></object>
<form action="https://spy.example/m"><input name=password value="type here"><button>Send</button></form>
<img src="https://spy.example/open.gif?u=1" width="1" height="1"><img alt="Our logo" src="https://spy.example/logo.png" srcset="https://spy.example/logo2.png 2x"><picture><source srcset="https://spy.example/n.png"><img alt="Banner" src="//spy.example/o.png"></picture>
<img src="cid:pic1@x" width="60" height="60" alt="chart">
<ul><li>First point</li><li>Second point</li></ul><ol start="4"><li><p>Fourth clause</p><ol type="a"><li>Part of it</li></ol></li><li value="9">Ninth clause</li></ol><table><tr><th>Item</th><th>Price</th></tr><tr><td>Desk</td><td>$1,250.00</td></tr></table><div class="cover">Last line</div></body></html>`;
const PNG = Buffer.from(PIXELS, 'base64');

test.describe('email', () => {
  /** Fails if anything at all is asked from another address. */
  const quiet = async (page: Page) => { const asked: string[] = []; await page.context().route(/spy\.example/, (r) => { asked.push(r.request().url()); return r.abort(); }); return asked; };

  test('becomes a PDF with its sender, date and attachments, and nothing in it runs or tells the sender', async ({ page }) => {
    const asked = await quiet(page);
    const mail = eml('contract.eml', { html: HOSTILE, parts: [
      { type: 'image/png', name: 'chart.png', id: 'pic1@x', data: PNG }, { type: 'application/pdf', name: 'terms.pdf', data: (await makePdf('terms.pdf', ['The small print'])).buffer },
      { type: 'application/octet-stream', name: 'invoice.pdf.exe', data: Buffer.from('MZ program') }, { type: 'text/plain', name: '../../etc/passwd', data: Buffer.from('names') },
    ] });
    await start(page, mail, 'pdf');
    await expect(page.locator('.pv')).toContainText('Dear Sam');
    await go(page, 'Convert');
    await expect(outputs(page)).toHaveText(['contract.pdf', 'terms.pdf', '_.._etc_passwd']);
    const { data } = await save(page);
    const text = (await openPdf(data)).map((p) => p.text).join(' ');
    for (const said of ['Contract for Müller', 'Zoë Baker <zoe@example.com>', 'Sam Lee <sam@example.org>; office@example.org', 'legal@example.org', 'Tuesday, 3 March 2026, 09:05 (UTC−05:00)', 'terms.pdf', 'invoice.pdf.exe', 'Dear Sam', 'The offer is final', '• First point', '4. Fourth clause', 'a. Part of it', '9. Ninth clause', '$1,250.00', 'Our logo', 'Last line']) expect(text).toContain(said);
    for (const never of ['HIDDEN-PREHEADER', 'hacked', 'type here', 'font-family']) expect(text).not.toContain(never);
    const raw = data.toString('latin1') + (await insides(data));
    expect(raw).toContain('https://example.com/offer');
    expect(raw).not.toMatch(/javascript:|spy\.example/);
    await expect(notes(page).filter({ hasText: '2 pictures are kept on the web' })).toHaveCount(1);
    await expect(notes(page).filter({ hasText: 'invoice.pdf.exe is a program' })).toHaveCount(1);
    // Reading it large lays the same pages out again.
    await page.getByRole('button', { name: 'Open' }).click();
    await expect(page.locator('.rd-page canvas').first()).toBeVisible({ timeout: 30_000 });
    expect(asked).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { hacked?: number }).hacked)).toBeUndefined();
  });

  test('becomes a Word file with its lists, links, tables and pictures, and plain text', async ({ page }) => {
    const asked = await quiet(page);
    await start(page, eml('contract.eml', { html: HOSTILE, parts: [{ type: 'image/png', name: 'chart.png', id: 'pic1@x', data: PNG }] }), 'word');
    await go(page, 'Convert');
    const { name, data } = await save(page);
    expect(name).toBe('contract.docx');
    const xml = await wordXml(data);
    for (const said of ['Contract for Müller', 'Dear ', 'Sam', 'First point', 'Desk', 'Last line']) expect(xml).toContain(said);
    // Clause numbers stay the ones the writer gave.
    const lists = await (await JSZip.loadAsync(data)).file('word/numbering.xml')!.async('string');
    for (const n of [4, 9]) expect(lists).toContain(`<w:start w:val="${n}"/>`);
    expect(xml).toContain('<w:numPr>'); expect(xml).toContain('<w:tbl>'); expect(xml).toContain('<w:hyperlink'); expect(xml).toMatch(/<w:b\/>.*?Sam/);
    expect(xml).not.toMatch(/HIDDEN-PREHEADER|hacked/);
    expect((await zipNames(data)).filter((f) => /media\/.*png/.test(f))).toHaveLength(1);
    await page.locator('.ws-pick select').selectOption('txt');
    await go(page, 'Convert');
    const text = (await save(page)).data.toString();
    expect(text).toMatch(/^Subject: Contract for Müller\nFrom: Zoë Baker <zoe@example.com>\nTo: /);
    expect(text).toContain('• First point\n• Second point'); expect(text).toMatch(/4\. Fourth clause\n+ {2}a\. Part of it\n+9\. Ninth clause/);
    expect(text).toContain('Dear Sam,'); expect(text).not.toContain('HIDDEN');
    expect(asked).toEqual([]);
  });

  test('its attachments can be added as pages, also those of an email inside it', async ({ page }) => {
    const inner = eml('inner.eml', { text: 'Words of the first email', headers: { Subject: 'The first email' } });
    await start(page, eml('all.eml', { text: 'See attached.\nhttps://example.com/x', parts: [
      { type: 'application/pdf', name: 'terms.pdf', data: (await makePdf('t', ['The small print'])).buffer }, { type: 'text/csv', name: 'prices.csv', data: Buffer.from('Item,Price\nDesk,1250\n') },
      { type: 'application/zip', name: 'files.zip', data: Buffer.from('PK..') }, { type: 'message/rfc822', name: 'first.eml', data: inner.buffer },
    ] }), 'pdf');
    await choose(page, 'Add as pages');
    await go(page, 'Convert');
    await expect(outputs(page)).toHaveText(['all.pdf', 'files.zip']);
    const pages = (await openPdf((await save(page)).data)).map((p) => p.text);
    expect(pages).toHaveLength(4);
    expect(pages[0]).toContain('See attached.'); expect(pages[1]).toContain('The small print'); expect(pages[2]).toContain('Desk'); expect(pages[3]).toContain('Words of the first email');
    await choose(page, 'Only list them');
    await go(page, 'Convert');
    await expect(outputs(page)).toHaveText(['all.pdf']);
  });

  test('from Outlook opens too, with the letter it keeps wrapped up', async ({ page }) => {
    const rtf = String.raw`{\rtf1\ansi\ansicpg1252\fromhtml1 \deff0{\fonttbl{\f0\fswiss Arial;}{\f1\fnil\fcharset238 Calibri;}}{\*\htmltag64 <html><body>}\htmlrtf {\htmlrtf0 {\*\htmltag64 <p>}\htmlrtf {\htmlrtf0 Good morning, {\*\htmltag84 <b>}\htmlrtf {\b \htmlrtf0 see you in {\f1 Krak\'f3w}\htmlrtf }\htmlrtf0 {\*\htmltag92 </b>} \u8364?20 \{ok\}\htmlrtf\par}\htmlrtf0 {\*\htmltag72 </p>}{\*\htmltag27 </body></html>}}`;
    await start(page, msg('meeting.msg', { rtf, body: 'plain', files: [{ name: 'plan.txt', data: Buffer.from('The plan') }], inside: { subject: 'Older words', body: 'What was said before' } }), 'pdf');
    await go(page, 'Convert');
    await expect(outputs(page)).toHaveText(['meeting.pdf', 'plan.txt', 'Older words.msg']);
    const text = (await openPdf((await save(page)).data)).map((p) => p.text).join(' ');
    for (const said of ['Meeting in Kraków', 'Zoë Baker <zoe@example.com>', 'Sam Lee <sam@example.org>', 'Legal <legal@example.org>', '3 March 2026, 14:05 (UTC)', 'plan.txt (8 bytes)', 'Good morning, see you in Kraków €20 {ok}']) expect(text).toContain(said);
    expect((await save(page, page.locator('.ws-result').nth(1))).data.toString()).toBe('The plan');
    await choose(page, 'Add as pages');
    await go(page, 'Convert');
    expect((await openPdf((await save(page)).data)).map((p) => p.text).join(' ')).toContain('What was said before');
  });
});

test('a pile of office files is done side by side, each with its own job', async ({ page }) => {
  await page.goto('/');
  await addFiles(page, [await excel(), csv('list.csv', 'a,b\n1,2\n'), await word(), eml('note.eml', { text: 'Hello' }), await makePdf('plan.pdf', ['One'])]);
  const jobs: Array<[string, string[]]> = [['sales.xlsx', ['PDF', 'Word', 'CSV']], ['list.csv', ['PDF', 'Word', 'Excel']], ['offer.docx', ['PDF', 'Excel', 'Text']], ['note.eml', ['PDF', 'Word', 'Text']], ['plan.pdf', ['Word', 'Excel', 'Text', 'Compress', 'Split']]];
  const file = (name: string) => page.locator('.ws-file').filter({ hasText: name });
  for (const [name, list] of jobs) { await expect(file(name).locator('option:not([hidden])')).toHaveText(list); await file(name).locator('select').selectOption({ label: list[1] }); }
  await page.locator('.ws-go').click();
  await expect(page.locator('.ws-mark[data-status=done]')).toHaveCount(4, { timeout: 60_000 });
  await expect(file('plan.pdf').locator('.ws-err')).toContainText('No tables');
  await expect(page.locator('.ws-count')).toHaveText('4/5 done');
});
