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

/** Gives Convert some files, and the first of them a job. Fails if the page ever sends something away. */
export async function addFiles(page: Page, files: Input | Input[] | string, job?: string) {
  page.on('request', (r) => { if (r.method() !== 'GET') throw new Error(`something was sent to ${r.url()}`); });
  await page.locator('main input[type=file]').first().setInputFiles(files);
  if (job) await page.locator('.ws-pick select').first().selectOption(job);
}
/** Presses the main button, which has to say this, and waits for the first file. */
export async function go(page: Page, says: string) {
  await expect(page.locator('.ws-go').first()).toHaveText(says);
  await page.locator('.ws-go').first().click();
  await expect(page.locator('.ws-file .ws-mark').first()).toHaveAttribute('data-status', 'done', { timeout: 60_000 });
}
export async function save(page: Page, link?: Locator): Promise<{ name: string; data: Buffer }> {
  const waiting = page.waitForEvent('download');
  await (link ?? page.locator('.ws-file .ws-result').first()).click();
  const file = await waiting;
  return { name: file.suggestedFilename(), data: fs.readFileSync(await file.path()) };
}
/** Pick one of a row of choices. */
export const choose = (page: Page, name: string) => page.getByRole('radio', { name, exact: true }).check();

const bytesOf = (b64: string) => Buffer.from(Uint8Array.from(Buffer.from(b64, 'base64')).buffer);
/** Drawn people in front of a wall. The skin starts at `top` and ends at `chin`, so the head can be measured in the result. */
export const FACE = { width: 3000, height: 4000, x: 1500, top: 900, chin: 2100 };
export const facePhoto = (page: Page, change: Partial<typeof FACE> & { wall?: string; skin?: string; lamp?: boolean; soft?: number; /** The camera was held on its side. */ side?: boolean; /** Someone else in the photo. */ friend?: { x: number; top: number; chin: number } } = {}) => page.evaluate((f) => {
  const c = Object.assign(document.createElement('canvas'), f.side ? { width: f.height, height: f.width } : { width: f.width, height: f.height }); const g = c.getContext('2d')!;
  if (f.side) { g.translate(f.height, 0); g.rotate(Math.PI / 2); }
  g.fillStyle = f.wall ?? '#f7f7f5'; g.fillRect(0, 0, f.width, f.height);
  if (f.soft) g.filter = `blur(${f.soft}px)`;
  for (const who of [...(f.friend ? [f.friend] : []), f]) {
  const tall = who.chin - who.top; const at = (dx: number, dy: number) => [who.x + dx * tall, who.top + dy * tall] as const;
  const oval = (dx: number, dy: number, rx: number, ry: number, colour: string) => { g.fillStyle = colour; g.beginPath(); g.ellipse(...at(dx, dy), rx * tall, ry * tall, 0, 0, 7); g.fill(); };
  g.fillStyle = '#1d5a3a'; g.fillRect(...at(-0.17, 0.85), 0.34 * tall, 0.4 * tall); // a green scarf, so that the chin can be told from the neck
  oval(0, 2.05, 0.95, 0.95, '#22335c');
  oval(0, 0.5, 0.37, 0.5, f.skin ?? '#a8704c');
  for (const s of [-1, 1]) { oval(s * 0.15, 0.45, 0.06, 0.03, '#fff'); oval(s * 0.15, 0.45, 0.028, 0.028, '#241710'); oval(s * 0.15, 0.37, 0.075, 0.012, '#3a2415'); }
  oval(0, 0.62, 0.045, 0.03, '#8f5a3a'); oval(0, 0.78, 0.11, 0.022, '#7c3430');
  if (f.lamp) { g.fillStyle = 'rgba(0,0,0,.45)'; g.beginPath(); g.ellipse(...at(0, 0.5), 0.37 * tall, 0.5 * tall, 0, -Math.PI / 2, Math.PI / 2); g.fill(); }
  }
  return c.toDataURL('image/jpeg', 0.95).split(',')[1];
}, { ...FACE, ...change }).then(bytesOf);

/** An A4 page on a dark table, seen by a phone held at an angle. Its corners are red, green, blue and black, clockwise from the top left. */
export const pagePhoto = (page: Page, { shadow = false, table = '#4b3a2b', words = 'INVOICE 2041' } = {}) => page.evaluate(([dim, wood, text]) => {
  const flat = Object.assign(document.createElement('canvas'), { width: 1050, height: 1485 }); const p = flat.getContext('2d')!;
  p.fillStyle = '#f4f1ea'; p.fillRect(0, 0, 1050, 1485);
  for (const [colour, x, y] of [['#e02020', 0, 0], ['#18a040', 970, 0], ['#2040e0', 970, 1405], ['#101010', 0, 1405]] as const) { p.fillStyle = colour; p.fillRect(x + 20, y + 20, 40, 40); }
  p.fillStyle = '#1c1c1c'; p.font = 'bold 84px Arial'; p.fillText(text as string, 130, 260);
  p.font = '34px Arial'; for (let i = 0; i < 22; i += 1) p.fillText('Goods delivered to the office on the second floor', 130, 380 + i * 44);
  const from = p.getImageData(0, 0, 1050, 1485).data;
  const [w, h] = [1800, 2400]; const c = Object.assign(document.createElement('canvas'), { width: w, height: h }); const g = c.getContext('2d')!;
  g.fillStyle = wood as string; g.fillRect(0, 0, w, h); const shot = g.getImageData(0, 0, w, h);
  // A pinhole camera: the page is turned a little, then leaned back.
  const [turn, lean] = [0.09, 0.5]; const lens = 0.75 * h; const away = 2050;
  const [cx, sx, cz, sz] = [Math.cos(lean), Math.sin(lean), Math.cos(turn), Math.sin(turn)];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const [u, v] = [(x - w / 2) / lens, (y - h / 2) / lens];
    const s = (away * cx) / (cx + sx * v); // where the ray meets the page
    const [px, py] = [u * s, (v * s) * cx - (s - away) * sx];
    const a = Math.floor(px * cz + py * sz + 525); const b = Math.floor(-px * sz + py * cz + 742);
    if (a < 0 || b < 0 || a >= 1050 || b >= 1485) continue;
    const [i, j] = [(y * w + x) * 4, (b * 1050 + a) * 4]; const light = dim ? 1 - 0.5 * Math.min(1, Math.max(0, (x - 700) / 500)) : 1;
    for (let n = 0; n < 3; n += 1) shot.data[i + n] = from[j + n] * light;
  }
  g.putImageData(shot, 0, 0);
  return c.toDataURL('image/jpeg', 0.93).split(',')[1];
}, [shadow, table, words] as const).then(bytesOf);

/** Reads colours out of a picture, in the browser. */
export const colours = (page: Page, picture: Buffer, spots: Array<[number, number]>) => page.evaluate(async ([b64, list]) => {
  const bitmap = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${b64}`)).blob());
  const c = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height }); const g = c.getContext('2d')!; g.drawImage(bitmap, 0, 0);
  return list.map(([x, y]) => [...g.getImageData(Math.round(x * (bitmap.width - 1)), Math.round(y * (bitmap.height - 1)), 1, 1).data.slice(0, 3)]);
}, [picture.toString('base64'), spots] as const);
