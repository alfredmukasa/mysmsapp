/** Makes PDFs with everything that gets lost easily: logos beside words, columns, watermarks, stamps, scans and filled-in forms. */
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, PDFName, StandardFonts, clip, closePath, degrees, endPath, lineTo, moveTo, popGraphicsState, pushGraphicsState, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { asPdf, type Input } from './made';

const file = (name: string) => new Uint8Array(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/conversion', name)));
const WORDS = 'The quick brown fox jumps over the lazy dog while seven wizards quietly mix a strong brew of herbs and the village waits for news from the harbour'.split(' ');
type Kit = { doc: PDFDocument; plain: PDFFont; bold: PDFFont; logo: PDFImage; photo: PDFImage; seal: PDFImage };
async function make(name: string, draw: (kit: Kit) => Promise<void> | void): Promise<Input> {
  const doc = await PDFDocument.create();
  const kit = { doc, plain: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold), logo: await doc.embedPng(file('mark.png')), photo: await doc.embedJpg(file('photo.jpg')), seal: await doc.embedPng(file('seal.png')) };
  await draw(kit);
  return asPdf(name, await doc.save());
}
/** Words in lines no wider than `width`, from the top down. Returns where the next line would start. */
export function write(page: PDFPage, font: PDFFont, text: string, { x, y, width, size = 11, lead = 14, color = rgb(0, 0, 0) }: { x: number; y: number; width: number; size?: number; lead?: number; color?: ReturnType<typeof rgb> }): number {
  let line = '';
  for (const word of text.split(' ')) { if (font.widthOfTextAtSize(`${line} ${word}`, size) > width && line) { page.drawText(line, { x, y, size, font, color }); y -= lead; line = word; } else line = line ? `${line} ${word}` : word; }
  page.drawText(line, { x, y, size, font, color }); return y - lead;
}
export const prose = (n: number, from = 0) => Array.from({ length: n }, (_, i) => WORDS[(i + from) % WORDS.length]).join(' ');

/** A letter: a logo at the right of a heading, a seal beside three lines of text, a coloured bar, a table with red lines and a picture in a cell. */
export const letter = (name = 'letter.pdf') => make(name, ({ doc, plain, bold, logo, photo, seal }) => {
  const page = doc.addPage([612, 792]);
  page.drawImage(logo, { x: 452, y: 690, width: 90, height: 60 }); page.drawText('Harbour Supplies', { x: 70, y: 715, size: 22, font: bold, color: rgb(0.09, 0.34, 0.64) });
  page.drawImage(seal, { x: 70, y: 590, width: 70, height: 70 }); write(page, plain, `Sealed ${prose(38)}.`, { x: 152, y: 645, width: 388 });
  page.drawRectangle({ x: 70, y: 540, width: 472, height: 28, color: rgb(0.04, 0.24, 0.31) }); page.drawText('White words on a bar', { x: 80, y: 549, size: 12, font: bold, color: rgb(1, 1, 1) });
  const red = rgb(0.8, 0.1, 0.1); const ys = [510, 490, 430, 410]; const xs = [70, 230, 400, 542];
  for (const y of ys) page.drawLine({ start: { x: 70, y }, end: { x: 542, y }, color: red, thickness: 1.5 }); for (const x of xs) page.drawLine({ start: { x, y: 510 }, end: { x, y: 410 }, color: red, thickness: 1.5 });
  [['Picture', 'Name', 'Price'], ['', 'Desk lamp', '$40.00'], ['None', 'Chair', '$99.50']].forEach((row, r) => row.forEach((t, c) => { if (t) page.drawText(t, { x: xs[c] + 6, y: [496, 456, 416][r], size: 11, font: r ? plain : bold }); }));
  page.drawImage(photo, { x: 80, y: 435, width: 75, height: 50 });
  write(page, plain, `Closing ${prose(30, 5)}.`, { x: 70, y: 380, width: 472 });
});

/** An article in two columns under one title, with a picture in the second column, on two pages. Each column starts with a word of its own. */
export const article = (name = 'article.pdf') => make(name, ({ doc, plain, bold, photo }) => {
  ['One', 'Two'].forEach((n, i) => {
    const page = doc.addPage([612, 792]); if (!i) page.drawText('News from the harbour', { x: 60, y: 735, size: 24, font: bold });
    const top = i ? 735 : 700;
    write(page, plain, `Left${n} ${prose(i ? 190 : 240)}.`, { x: 60, y: top, width: 236, size: 10, lead: 13 });
    page.drawImage(photo, { x: 336, y: top - 130, width: 195, height: 130 }); write(page, plain, `Right${n} ${prose(i ? 120 : 160, 7)}.`, { x: 316, y: top - 150, width: 236, size: 10, lead: 13 });
  });
});

/** Two pages with the same logo and watermark, a page on its side, and a round picture. */
export const marked = (name = 'marked.pdf') => make(name, ({ doc, plain, bold, logo, photo }) => {
  for (const n of [1, 2]) {
    const page = doc.addPage([612, 792]);
    page.drawText('CONFIDENTIAL', { x: 130, y: 250, size: 58, font: bold, color: rgb(0.8, 0.2, 0.2), opacity: 0.25, rotate: degrees(45) });
    page.drawImage(logo, { x: 496, y: 740, width: 54, height: 36 }); page.drawText(`Chapter ${n}`, { x: 60, y: 690, size: 20, font: bold });
    write(page, plain, `Body${n} ${prose(150, n)}.`, { x: 60, y: 660, width: 490 }); page.drawText(`Page ${n} of 2`, { x: 280, y: 30, size: 9, font: plain });
    if (n === 2) {
      const [cx, cy, r] = [300, 380, 60]; const ring = Array.from({ length: 40 }, (_, i) => [cx + r * Math.cos((i * Math.PI) / 20), cy + r * Math.sin((i * Math.PI) / 20)]);
      page.pushOperators(pushGraphicsState(), moveTo(ring[0][0], ring[0][1]), ...ring.slice(1).map(([x, y]) => lineTo(x, y)), closePath(), clip(), endPath()); page.drawImage(photo, { x: 200, y: 313, width: 200, height: 134 }); page.pushOperators(popGraphicsState());
    }
  }
});

/** One ordinary page, one scan without words, one on its side and one scan that brings its words along. `scan` is a picture of a page. */
export const mixed = (scan: Buffer, name = 'mixed.pdf') => make(name, async ({ doc, plain, bold }) => {
  const picture = await doc.embedJpg(new Uint8Array(scan));
  const first = doc.addPage([612, 792]); first.drawText('Typed page', { x: 70, y: 700, size: 20, font: bold }); write(first, plain, `Typed ${prose(60)}.`, { x: 70, y: 670, width: 472 });
  const second = doc.addPage([612, 792]); second.drawImage(picture, { x: 0, y: 0, width: 612, height: 792 });
  const third = doc.addPage([792, 612]); third.drawText('Wide page', { x: 70, y: 540, size: 20, font: bold }); write(third, plain, `Wide ${prose(60, 9)}.`, { x: 70, y: 510, width: 650 });
  const fourth = doc.addPage([612, 792]); fourth.drawImage(picture, { x: 0, y: 0, width: 612, height: 792 });
  // The words of the scan, unseen and each at its own place, the way a scanner program adds them.
  const said: Array<[string, number, number]> = [['Delivery note 77', 24, 702], ['Twelve boxes of paper were left at the front desk.', 14, 628], ['Please sign below and send this page back today.', 14, 602.8], ['Driver: Sam Example', 14, 577.6], ['Total weight: 48 kg', 14, 552.4]];
  fourth.pushOperators(pushGraphicsState()); fourth.node.normalize(); const font = fourth.node.newFontDictionary('Hid', plain.ref).asString().slice(1);
  const hidden = doc.context.register(doc.context.stream(`q BT 3 Tr ${said.map(([t, size, y]) => `/${font} ${size} Tf 1 0 0 1 68.4 ${y} Tm ${plain.encodeText(t).toString()} Tj`).join(' ')} ET Q`)); fourth.pushOperators(popGraphicsState());
  await doc.flush(); fourth.node.addContentStream(hidden);
});

/** A form that was filled in, with a stamp, a yellow mark and a place for a signature. */
export const form = (name = 'form.pdf') => make(name, async ({ doc, plain, seal }) => {
  const page = doc.addPage([612, 792]); const f = doc.getForm();
  page.drawText('Name:', { x: 70, y: 700, size: 12, font: plain }); const t = f.createTextField('name'); t.setText('Ada Example'); t.addToPage(page, { x: 120, y: 692, width: 220, height: 22 });
  page.drawText('I agree', { x: 95, y: 660, size: 12, font: plain }); const c = f.createCheckBox('ok'); c.addToPage(page, { x: 70, y: 656, width: 16, height: 16 }); c.check();
  page.drawText('These words are marked in yellow', { x: 70, y: 620, size: 12, font: plain }); write(page, plain, prose(50), { x: 70, y: 590, width: 472 });
  const ctx = doc.context; const quads = [70, 632, 252, 632, 70, 616, 252, 616];
  const mark = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Highlight', Rect: [70, 616, 252, 632], QuadPoints: quads, C: [1, 0.9, 0.2], F: 4 }));
  const look = ctx.register(ctx.stream('q 100 0 0 100 0 0 cm /Seal Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 100], Resources: { XObject: { Seal: seal.ref } } }));
  const stamp = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Stamp', Rect: [400, 560, 500, 660], F: 4, AP: { N: look } }));
  const sign = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: 'sign', Rect: [70, 440, 250, 490], F: 4, P: page.ref }));
  for (const a of [mark, stamp, sign]) page.node.addAnnot(a);
  f.acroForm.addField(sign); void PDFName;
});

/** An invoice as accounting programs print it: prices outside the lines of the table, names on a coloured bar, a table with lines between its rows only, a frame with a few words, and a footer whose ends lie far apart. */
export const ledger = (name = 'ledger.pdf') => make(name, ({ doc, plain, bold }) => {
  const dark = rgb(0.04, 0.24, 0.31); const white = rgb(1, 1, 1);
  for (let n = 1; n <= 2; n += 1) {
    const page = doc.addPage([612, 792]); const put = (t: string, x: number, y: number, more: { font?: PDFFont; color?: ReturnType<typeof rgb>; to?: number } = {}) => { const font = more.font ?? plain; page.drawText(t, { x: more.to ? more.to - font.widthOfTextAtSize(t, 10) : x, y, size: 10, font, color: more.color }); };
    put('Ledger', 40, 30); put(`Page ${n} of 2`, 0, 30, { to: 590 }); if (n === 2) { write(page, plain, `Second ${prose(20)}.`, { x: 60, y: 700, width: 480 }); continue; }
    page.drawRectangle({ x: 60, y: 700, width: 420, height: 20, color: dark }); ['Code', 'Name', 'Price'].forEach((t, i) => put(t, [64, 144, 364][i], 706, { font: bold, color: white }));
    for (const y of [700, 660, 620, 580]) page.drawLine({ start: { x: 140, y }, end: { x: 360, y }, thickness: 1 }); for (const x of [140, 360]) page.drawLine({ start: { x, y: 700 }, end: { x, y: 580 }, thickness: 1 });
    [['A-1', 'Desk lamp', '$1,234.50'], ['A-2', 'Blue lamp', '-$20.00'], ['A-3', 'Chair', '$99.50']].forEach(([a, b, c], i) => { const y = 666 - i * 40; put(a, 64, y); put(b, 146, y); put(c, 0, y, { to: 476 }); });
    // Lines between the rows only, and one cell with a colour of its own.
    page.drawRectangle({ x: 240, y: 480, width: 100, height: 20, color: rgb(1, 0.78, 0.81) });
    for (const y of [520, 500, 480, 460]) page.drawLine({ start: { x: 60, y }, end: { x: 480, y }, color: rgb(0.2, 0.4, 0.8), thickness: 1 }); for (const x of [60, 480]) page.drawLine({ start: { x, y: 520 }, end: { x, y: 460 }, color: rgb(0.2, 0.4, 0.8), thickness: 1 });
    [['Month', 'Score', 'Due'], ['January', '35', '01-01-2026'], ['February', '88', '19-03-2026']].forEach((r, i) => { const y = 506 - i * 20; put(r[0], 64, y); if (i) { put(r[1], 0, y, { to: 336 }); put(r[2], 0, y, { to: 476 }); } else { put(r[1], 244, y); put(r[2], 344, y); } });
    page.drawRectangle({ x: 60, y: 400, width: 150, height: 40, color: rgb(1, 0.95, 0.87) }); put('Checked by the office', 68, 424);
    page.drawRectangle({ x: 280, y: 220, width: 240, height: 200, borderColor: rgb(0.7, 0.7, 0.7), borderWidth: 1 }); put('Sales', 385, 400, { font: bold }); ['Jan', 'Feb', 'Mar', 'Apr'].forEach((t, i) => put(t, 300 + i * 56, 228));
  }
});
