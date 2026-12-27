/**
 * Open fonts that take up exactly the same room as the usual office fonts, so lines break where
 * they do in Word: Carlito for Calibri, Arimo for Arial, Tinos for Times, Cousine for Courier.
 * Each is fetched from this site only when a document needs it.
 */
import type { PDFDocument, PDFFont } from 'pdf-lib';
import ranges from '@fontsource/arimo/unicode.json';

const urls = import.meta.glob<string>('/node_modules/@fontsource/{arimo,tinos,cousine,carlito}/files/*-{400,700}-{normal,italic}.woff', { query: '?url', import: 'default', eager: true });

export type Family = 'arimo' | 'tinos' | 'cousine' | 'carlito';
const ORDER = ['latin', 'latin-ext', 'vietnamese', 'cyrillic', 'cyrillic-ext', 'greek', 'greek-ext', 'hebrew'];
const table = ORDER.map((name) => ({
  name,
  spans: ((ranges as Record<string, string>)[name] ?? '').split(',').filter(Boolean).map((r) => { const [a, b] = r.replace('U+', '').split('-'); return [parseInt(a, 16), parseInt(b ?? a, 16)]; }),
}));

export const familyFor = (css: string): Family => {
  const name = css.split(',')[0].replace(/["']/g, '').trim().toLowerCase();
  if (/calibri|carlito|aptos|candara|corbel|segoe/.test(name)) return 'carlito';
  if (/courier|consolas|menlo|monaco|mono|cousine/.test(name)) return 'cousine';
  if (/times|tinos|cambria|georgia|garamond|palatino|antiqua|baskerville|century|bookman|serif/.test(name) && !/sans/.test(name)) return 'tinos';
  return 'arimo';
};

/** The font file that holds this letter, or '' when none of ours does. */
const cache = new Map<string, string>();
export function subsetOf(family: Family, char: string): string {
  const key = `${family}${char}`;
  let hit = cache.get(key);
  if (hit === undefined) {
    const code = char.codePointAt(0)!;
    hit = table.find(({ name, spans }) => spans.some(([a, b]) => code >= a && code <= b) && fileOf(family, name, false, false))?.name ?? '';
    cache.set(key, hit);
  }
  return hit;
}

const fileOf = (family: Family, subset: string, bold: boolean, italic: boolean) => urls[`/node_modules/@fontsource/${family}/files/${family}-${subset}-${bold ? 700 : 400}-${italic ? 'italic' : 'normal'}.woff`];
export type Face = { family: Family; subset: string; bold: boolean; italic: boolean };
export const faceKey = (f: Face) => `${f.family}-${f.subset}-${f.bold ? 'b' : ''}${f.italic ? 'i' : ''}`;
export const cssName = (family: Family) => `office-${family}`;

/** Loads fonts for the page to measure with, and puts the same files in the PDF. */
export class FontShelf {
  private data = new Map<string, Promise<ArrayBuffer>>();
  private shown: FontFace[] = [];
  private embedded = new Map<string, Promise<PDFFont>>();

  private bytes(face: Face) {
    const key = faceKey(face);
    if (!this.data.has(key)) {
      this.data.set(key, fetch(fileOf(face.family, face.subset, face.bold, face.italic)).then((r) => {
        if (!r.ok) throw new Error('A font needed for this document could not be loaded. Check your connection and try again.');
        return r.arrayBuffer();
      }));
    }
    return this.data.get(key)!;
  }

  async show(faces: Face[]) {
    await Promise.all(faces.map(async (f) => {
      const face = new FontFace(cssName(f.family), await this.bytes(f), { weight: f.bold ? '700' : '400', style: f.italic ? 'italic' : 'normal', unicodeRange: (ranges as Record<string, string>)[f.subset] });
      await face.load();
      document.fonts.add(face);
      this.shown.push(face);
    }));
  }

  async embed(doc: PDFDocument, face: Face): Promise<PDFFont> {
    const key = faceKey(face);
    if (!this.embedded.has(key)) this.embedded.set(key, this.bytes(face).then((b) => doc.embedFont(b, { subset: true })));
    return this.embedded.get(key)!;
  }

  clear() { this.shown.forEach((f) => document.fonts.delete(f)); this.shown = []; }
}
