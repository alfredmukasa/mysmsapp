/** Makes files to try the tools with, and reads back what the tools made. */
import fs from 'node:fs';
import JSZip from 'jszip';
import { PDFDocument, PDFRawStream, StandardFonts, decodePDFRawStream } from 'pdf-lib';
import type { Locator, Page } from '@playwright/test';
import { expect } from './helpers';

export type Input = { name: string; mimeType: string; buffer: Buffer };
export const asPdf = (name: string, bytes: Uint8Array): Input => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(bytes) });

/** One page for each text. The second value of a pair is the answer in a form box on that page. */
export async function makePdf(name: string, pages: Array<string | [string, string]>, picture?: Buffer): Promise<Input> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const image = picture && await doc.embedJpg(picture);
  pages.forEach((p, i) => {
    const page = doc.addPage([612, 792]);
    if (image) page.drawImage(image, { x: 0, y: 100, width: 612, height: 612 });
    const [words, answer] = Array.isArray(p) ? p : [p, ''];
    page.drawText(words, { x: 60, y: 60, size: 20, font });
    if (answer) { const box = doc.getForm().createTextField(`box${i}`); box.setText(answer); box.addToPage(page, { x: 60, y: 300, width: 200, height: 24 }); }
  });
  return asPdf(name, await doc.save());
}

/** What someone sees when they open the PDF: each page's words, turn and size. */
export async function openPdf(data: Buffer): Promise<Array<{ text: string; turn: number; width: number; height: number }>> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({ data: new Uint8Array(data), verbosity: 0 }).promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const page = await doc.getPage(n);
    const { items } = await page.getTextContent();
    const [x0, y0, x1, y1] = page.view;
    pages.push({ text: items.map((i) => ('str' in i ? i.str + (i.hasEOL ? ' ' : '') : '')).join('').replace(/\s+/g, ' ').trim(), turn: page.rotate, width: Math.round(x1 - x0), height: Math.round(y1 - y0) });
  }
  await doc.destroy();
  return pages;
}

/** Everything stored in the PDF, unpacked, to prove that something is really gone. */
export async function insides(data: Buffer): Promise<string> {
  const doc = await PDFDocument.load(data);
  let all = data.toString('latin1');
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    all += o.toString();
    if (o instanceof PDFRawStream) try { all += Buffer.from(decodePDFRawStream(o).decode()).toString('latin1'); } catch { /* a picture */ }
  }
  return all;
}
/** The ways a PDF may write the same word. */
export const spellings = (word: string) => [word, Buffer.from(word).toString('hex').toUpperCase(), [...word].map((c) => `00${c.charCodeAt(0).toString(16).toUpperCase()}`).join('')];

export const wordXml = async (data: Buffer) => (await JSZip.loadAsync(data)).file('word/document.xml')!.async('string');
export const zipNames = async (data: Buffer) => Object.keys((await JSZip.loadAsync(data)).files);

/** Width and height of a JPG or PNG, and its dots per inch when it says so. */
export function pictureInfo(b: Buffer): { width: number; height: number; dpi?: number } {
  if (b.readUInt32BE(0) === 0x89504e47) {
    const at = b.indexOf('pHYs');
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), dpi: at > 0 ? Math.round(b.readUInt32BE(at + 4) * 0.0254) : undefined };
  }
  for (let i = 2; i < b.length;) {
    const [mark, length] = [b[i + 1], b.readUInt16BE(i + 2)];
    if (mark >= 0xc0 && mark <= 0xc3) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7), dpi: b[13] === 1 ? b.readUInt16BE(14) : undefined };
    i += 2 + length;
  }
  throw new Error('not a picture');
}

/** A detailed picture, drawn by the browser so it behaves like a photo. */
export const photo = (page: Page, width: number, height: number, words = '') => page.evaluate(([w, h, text]) => {
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h }); const g = c.getContext('2d')!;
  const fade = g.createLinearGradient(0, 0, w as number, h as number); fade.addColorStop(0, '#246'); fade.addColorStop(0.5, '#eb8'); fade.addColorStop(1, '#263');
  g.fillStyle = fade; g.fillRect(0, 0, w as number, h as number);
  let seed = 7; const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  if (!text) for (let i = 0; i < 4000; i += 1) { g.fillStyle = `hsla(${next() * 360},55%,50%,.35)`; g.beginPath(); g.arc(next() * (w as number), next() * (h as number), next() * 40, 0, 7); g.fill(); }
  else { g.fillStyle = '#fff'; g.fillRect(0, 0, w as number, h as number); g.fillStyle = '#000'; g.font = '56px Arial'; g.fillText(text as string, 40, (h as number) / 2); }
  return c.toDataURL('image/jpeg', 0.95).split(',')[1];
}, [width, height, words] as const).then((b64) => Buffer.from(Uint8Array.from(Buffer.from(b64, 'base64')).buffer)); // memory of its own, which pdf-lib needs
export const asPhoto = (name: string, buffer: Buffer): Input => ({ name, mimeType: 'image/jpeg', buffer });

/** Opens a tool and gives it files. Fails if the tool ever sends something away. */
export async function openTool(page: Page, id: string, files: Input | Input[] | string) {
  page.on('request', (r) => { if (r.method() !== 'GET') throw new Error(`${id} sent something to ${r.url()}`); });
  await page.goto(`/tools/${id}`);
  await page.locator('main input[type=file]').first().setInputFiles(files);
}
export async function run(page: Page, button: string | RegExp) {
  await page.getByRole('button', { name: button, exact: typeof button === 'string' }).click();
  await expect(page.getByRole('region', { name: 'Result' })).toBeVisible({ timeout: 60_000 });
}
export async function save(page: Page, link?: Locator): Promise<{ name: string; data: Buffer }> {
  const waiting = page.waitForEvent('download');
  await (link ?? page.locator('.tl-done .ws-result').first()).click();
  const file = await waiting;
  return { name: file.suggestedFilename(), data: fs.readFileSync(await file.path()) };
}
/** Pick one of a row of choices. */
export const choose = (page: Page, name: string) => page.getByRole('radio', { name, exact: true }).check();
