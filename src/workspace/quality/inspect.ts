/**
 * Looks inside files without using the converters: what an original holds, and what really arrived in a finished file.
 * It reads the bytes afresh, so a mistake of a converter can't hide itself here.
 */
import type JSZip from 'jszip';
import { measure, MIME, type PictureKind } from '../office/picture';
import { all, kids, linksOf, one, openZip, partOf } from '../office/unzip';

export type Box = { x0: number; y0: number; x1: number; y1: number };
/** A page, a sheet, a slide or a section. */
export type Place = {
  name: string; /** Pieces of text, in order. */ texts: string[]; pictures: number; charts: number; tables: number; /** Text boxes. */ words: number;
  /** Where its pictures are, in points. */ boxes?: Box[]; /** In points. */ size?: [number, number]; /** Filled cells, as row × 16384 + column. */ filled?: number[]; /** Written from right to left, so the order of its letters can differ. */ reversed?: boolean;
};
/** A picture or chart in a finished Word file. */
export type Thing = { name: string; kind: 'picture' | 'chart'; /** Which section. Headers and footers have none. */ place?: number; width: number; height: number; /** Tells whether it is the same picture. */ print?: string; /** Why nobody would see it. */ problem?: string; /** One plain colour. */ blank?: boolean; /** The picture itself. */ open?: () => Promise<Blob> };
export type Inside = { places: Place[]; things: Thing[]; /** Damage that keeps the file, or a part of it, from opening. */ faults: string[]; /** Words in headers and footers. */ edges: string };

const place = (name: string): Place => ({ name, texts: [], pictures: 0, charts: 0, tables: 0, words: 0 });
const broken = (what: string): Inside => ({ places: [], things: [], faults: [what], edges: '' });
const num = (v: string | null | undefined) => Number(v ?? 0) || 0;
const attr = (e: Element | undefined, name: string) => (e ? [...e.attributes].find((a) => a.localName === name)?.value : undefined);
const within = (e: Element, names: RegExp, stop?: Element) => { for (let a = e.parentElement; a && a !== stop; a = a.parentElement) if (names.test(a.localName)) return true; return false; };
const live = (from: Element | Document | null | undefined, name: string) => all(from, name).filter((e) => !within(e, /^Fallback$/));

/** A short mark that two copies of the same bytes share. */
export function printOf(data: Uint8Array): string { let [a, b] = [1, 0]; for (let i = 0; i < data.length; i += 1) { a = (a + data[i]) % 65521; b = (b + a) % 65521; } return `${data.length}-${a}-${b}`; }

/** Really opens a picture, the way Word has to. */
async function opens(data: Uint8Array): Promise<{ problem?: string; blank?: boolean }> {
  const { type } = measure(data); if (!data.length) return { problem: 'its picture is empty' };
  if (!(type in MIME)) return { problem: 'its picture is damaged' };
  try {
    const bitmap = await createImageBitmap(new Blob([data as BlobPart], { type: MIME[type as PictureKind] })); const c = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }); const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(bitmap, 0, 0, 64, 64); bitmap.close(); const p = g.getImageData(0, 0, 64, 64).data;
    let blank = true; for (let i = 4; i < p.length && blank; i += 1) if (Math.abs(p[i] - p[i % 4]) > 3) blank = false;
    return { blank };
  } catch { return { problem: 'its picture is damaged' }; }
}

/* ---- Word ---- */

/** `deep` also opens every picture and checks that nothing in the file leads nowhere. Meant for files made here. */
const openable = (zip: JSZip, part: string) => async () => { const data = await zip.file(part)!.async('uint8array'); const { type } = measure(data); return new Blob([data as BlobPart], { type: MIME[type as PictureKind] }); };
export async function insideWord(file: Blob, deep = false): Promise<Inside> {
  let zip: JSZip; try { zip = await openZip(file, { checkCRC32: deep }); } catch { return broken('The Word file can’t be opened.'); }
  const main = all(await partOf(zip, '_rels/.rels'), 'Relationship').find((r) => /\/officeDocument$/.test(r.getAttribute('Type') ?? ''))?.getAttribute('Target')?.replace(/^\//, '') ?? 'word/document.xml';
  const xml = await partOf(zip, main); const body = one(xml, 'body'); if (!body) return broken('The text of the Word file is missing or damaged.');
  const faults: string[] = []; const links = await linksOf(zip, main); const places = [place('')]; const things: Thing[] = []; let edges = '';
  if (deep) {
    const types = await partOf(zip, '[Content_Types].xml'); const ends = new Set(all(types, 'Default').map((d) => d.getAttribute('Extension')?.toLowerCase())); const named = new Set(all(types, 'Override').map((o) => o.getAttribute('PartName')));
    if (!types || !named.has(`/${main}`)) faults.push('The list of parts in the Word file is damaged.');
    for (const f of Object.values(zip.files)) if (!f.dir && f.name !== '[Content_Types].xml' && !named.has(`/${f.name}`) && !ends.has(f.name.split('.').pop()!.toLowerCase())) faults.push(`The Word file does not say what “${f.name}” is.`);
  }
  const shelf = new Map<string, Promise<{ print: string; problem?: string; blank?: boolean }>>();
  const picture = (part: string) => { if (!shelf.has(part)) shelf.set(part, (async () => { const data = await zip.file(part)?.async('uint8array').catch(() => null); if (!data) return { print: '', problem: 'its picture is missing from the file' }; return { print: printOf(data), ...(deep ? await opens(data) : {}) }; })()); return shelf.get(part)!; };

  const drawings = async (from: Element, to: Map<string, { type: string; target: string; outside: boolean }>, at?: number) => {
    for (const d of live(from, 'drawing')) for (const box of [...d.children].filter((c) => /^(inline|anchor)$/.test(c.localName))) {
      const ext = kids(box, 'extent')[0]; const [width, height] = [num(ext?.getAttribute('cx')) / 12700, num(ext?.getAttribute('cy')) / 12700]; const name = one(box, 'docPr')?.getAttribute('name') ?? ''; const base = { name, place: at, width, height }; const flat = width <= 0 || height <= 0 ? 'it has no size' : undefined;
      const chart = one(box, 'chart');
      if (chart) {
        const link = to.get(attr(chart, 'id') ?? ''); const part = link && await partOf(zip, link.target); const numbers = part && all(part, 'ser').some((s) => all(s, 'v').length);
        things.push({ ...base, kind: 'chart', problem: !part ? 'its chart is missing from the file' : !numbers ? 'its chart holds no numbers' : flat }); continue;
      }
      for (const blip of live(box, 'blip')) {
        const link = to.get(attr(blip, 'embed') ?? ''); if (!link && attr(blip, 'link') && !deep) { things.push({ ...base, kind: 'picture', problem: 'the file only holds a link to it' }); continue; }
        const found = link && !link.outside ? await picture(link.target) : { print: '', problem: 'nothing says which picture goes here' }; things.push({ ...base, kind: 'picture', print: found.print, blank: found.blank, problem: found.problem ?? flat, open: link && !found.problem ? openable(zip, link.target) : undefined });
      }
    }
    if (!deep) for (const v of live(from, 'imagedata')) things.push({ name: '', kind: 'picture', place: at, width: 1, height: 1, print: attr(v, 'id') });
  };

  /* headers, footers and notes */
  for (const { type, target, outside } of [...links.values()]) {
    if (outside) continue;
    if (deep && !zip.file(target)) { faults.push(`Something in the Word file leads to “${target}”, which is not there.`); continue; }
    if (!/^(header|footer|footnotes|endnotes)$/.test(type)) continue;
    const part = await partOf(zip, target); if (!part) { faults.push('A header or footer of the Word file is damaged.'); continue; }
    edges += `\n${live(part, 'p').map((p) => live(p, 't').map((t) => t.textContent).join('')).join('\n')}`; await drawings(part.documentElement, await linksOf(zip, target));
  }

  /* the pages */
  const said = (e: Element) => live(e, 't').filter((t) => !within(t, /^(del|moveFrom)$/, e) && !kids(kids(t.parentElement, 'rPr')[0], 'vanish').length).map((t) => t.textContent ?? '').join('');
  const sizeOf = (s: Element | undefined): [number, number] | undefined => { const z = kids(s, 'pgSz')[0]; return z ? [num(attr(z, 'w')) / 20, num(attr(z, 'h')) / 20] : undefined; };
  const read = async (e: Element): Promise<void> => {
    const now = places[places.length - 1]; const at = places.length - 1;
    if (e.localName === 'sdt' || e.localName === 'sdtContent' || e.localName === 'ins' || e.localName === 'customXml') { for (const c of e.children) await read(c); return; }
    if (e.localName === 'tbl') { now.tables += 1; for (const tc of live(e, 'tc')) if (!all(tc, 'tbl').length) { const text = said(tc); if (text.trim()) now.texts.push(text); } else for (const p of live(tc, 'p')) if (p.closest('*') && !within(p, /^tbl$/, tc)) { const text = said(p); if (text.trim()) now.texts.push(text); } await drawings(e, links, at); return; }
    if (e.localName !== 'p') return;
    const text = said(e); if (text.trim()) now.texts.push(text); await drawings(e, links, at);
    const end = kids(kids(e, 'pPr')[0], 'sectPr')[0]; if (end) { now.size = sizeOf(end); places.push(place('')); }
  };
  for (const e of body.children) await read(e);
  places[places.length - 1].size = sizeOf(kids(body, 'sectPr')[0]);
  for (const t of things) if (t.place !== undefined) places[t.place][t.kind === 'chart' ? 'charts' : 'pictures'] += 1;
  if (deep) for (const e of [...all(body, 'hyperlink'), ...all(body, 'headerReference'), ...all(body, 'footerReference')]) { const id = attr(e, 'id'); if (id && !/^_/.test(id) && !attr(e, 'anchor') && !links.has(id)) { faults.push('A link in the Word file leads nowhere.'); break; } }
  for (const t of things) if (deep && t.problem) faults.push(`${t.name || (t.kind === 'chart' ? 'A chart' : 'A picture')} can’t be shown: ${t.problem}.`);
  return { places, things, faults, edges };
}

/* ---- Excel ---- */

const colOf = (ref: string) => { let n = 0; for (const c of ref) { const v = c.charCodeAt(0) - 64; if (v < 1 || v > 26) break; n = n * 26 + v; } return n - 1; };
const on = (v: string | null | undefined) => /^(1|true)$/.test(v ?? '');

/** What lies on top of a sheet or a slide. */
function count(from: Element, into: Place, links: Map<string, { type: string }>) {
  for (const c of from.children) {
    if (c.localName === 'AlternateContent') { count(kids(c, 'Choice')[0] ?? kids(c, 'Fallback')[0] ?? c, into, links); continue; }
    if (/^(pic|graphicFrame|sp|grpSp)$/.test(c.localName) && on(one(c, 'cNvPr')?.getAttribute('hidden'))) continue;
    if (c.localName === 'pic') into.pictures += 1;
    else if (c.localName === 'graphicFrame') { if (one(c, 'chart')) into.charts += 1; else if (one(c, 'tbl')) into.tables += 1; }
    else if (c.localName === 'sp') { if (all(c, 't').some((t) => t.textContent?.trim())) into.words += 1; }
    else count(c, into, links);
  }
}

export async function insideExcel(file: Blob): Promise<Inside> {
  let zip: JSZip; try { zip = await openZip(file); } catch { return broken('The Excel file can’t be opened.'); }
  const main = all(await partOf(zip, '_rels/.rels'), 'Relationship').find((r) => /\/officeDocument$/.test(r.getAttribute('Type') ?? ''))?.getAttribute('Target')?.replace(/^\//, '') ?? 'xl/workbook.xml';
  const book = await partOf(zip, main); if (!book) return broken('The Excel file is damaged.');
  const links = await linksOf(zip, main); const faults: string[] = []; const places: Place[] = [];
  const shared = all(await partOf(zip, [...links.values()].find((l) => l.type === 'sharedStrings')?.target ?? ''), 'si').map((s) => all(s, 't').filter((t) => t.parentElement?.localName !== 'rPh').map((t) => t.textContent ?? '').join(''));
  for (const s of kids(one(book, 'sheets'), 'sheet')) {
    if (/hidden/i.test(s.getAttribute('state') ?? '')) continue;
    const now = place(s.getAttribute('name') ?? ''); const link = links.get(attr(s, 'id') ?? ''); if (link?.type === 'chartsheet') { now.charts = 1; places.push(now); continue; }
    const xml = link && await partOf(zip, link.target); if (!xml) { faults.push(`The sheet “${now.name}” is missing or damaged.`); continue; }
    const away = kids(one(xml, 'cols'), 'col').filter((c) => on(c.getAttribute('hidden'))).map((c) => [num(c.getAttribute('min')) - 1, num(c.getAttribute('max')) - 1]); now.filled = []; let r = -1;
    for (const row of kids(one(xml, 'sheetData'), 'row')) {
      r = row.getAttribute('r') ? num(row.getAttribute('r')) - 1 : r + 1; if (on(row.getAttribute('hidden'))) continue; let c = -1;
      for (const cell of kids(row, 'c')) {
        const ref = cell.getAttribute('r'); c = ref ? colOf(ref) : c + 1; if (away.some(([a, b]) => c >= a && c <= b)) continue;
        const type = cell.getAttribute('t'); if (type === 'e' && cell.getAttribute('vm')) { now.pictures += 1; continue; }
        const raw = type === 'inlineStr' ? all(cell, 't').map((t) => t.textContent ?? '').join('') : kids(cell, 'v')[0]?.textContent ?? ''; const text = type === 's' ? shared[num(raw)] ?? '' : raw;
        if (text.trim()) { now.filled.push(r * 16384 + c); now.texts.push(text); }
      }
    }
    const own = await linksOf(zip, link!.target);
    for (const d of kids(xml.documentElement, 'drawing')) {
      const at = own.get(attr(d, 'id') ?? ''); if (!at) continue; const shown = await partOf(zip, at.target); const to = await linksOf(zip, at.target);
      if (shown) count(shown.documentElement, now, to); else for (const l of to.values()) { if (l.type === 'image') now.pictures += 1; if (/chart/i.test(l.type)) now.charts += 1; }
    }
    places.push(now);
  }
  if (!places.length) faults.push('The Excel file has no sheets.');
  return { places, things: [], faults, edges: '' };
}

/* ---- PowerPoint ---- */

export async function insideSlides(file: Blob): Promise<Inside> {
  let zip: JSZip; try { zip = await openZip(file); } catch { return broken('The PowerPoint file can’t be opened.'); }
  const main = 'ppt/presentation.xml'; const show = await partOf(zip, main); if (!show) return broken('The PowerPoint file is damaged.'); const links = await linksOf(zip, main); const places: Place[] = [];
  for (const [i, s] of kids(one(show, 'sldIdLst'), 'sldId').entries()) {
    const id = [...s.attributes].find((a) => a.localName === 'id' && a.prefix)?.value ?? ''; const part = links.get(id)?.target ?? ''; const xml = await partOf(zip, part); if (!xml || /^(0|false)$/.test(xml.documentElement.getAttribute('show') ?? '')) continue;
    const now = place(`Slide ${i + 1}`); now.texts = live(xml, 'p').map((p) => all(p, 't').map((t) => t.textContent ?? '').join('')).filter((t) => t.trim()); const tree = one(xml, 'spTree'); if (tree) count(tree, now, await linksOf(zip, part)); places.push(now);
  }
  return { places, things: [], faults: [], edges: '' };
}

/* ---- PDF ---- */

const meet = (a: Box, b: Box): Box => ({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
const join = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
const area = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
/** How much of a box others cover, from 0 to 1. */
export const covered = (b: Box, by: Box[]) => Math.min(1, by.reduce((n, o) => n + area(meet(b, o)), 0) / Math.max(1, area(b)));

export async function insidePdf(file: Blob, signal?: AbortSignal): Promise<Inside> {
  const { readPdf, pdfjsLib: { OPS, Util } } = await import('../pdf/pdfjs'); let doc; try { doc = await readPdf(file); } catch (e) { return broken(e instanceof Error ? e.message : 'The PDF can’t be opened.'); }
  const places: Place[] = []; const images = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectGroup, OPS.paintInlineImageXObjectGroup, OPS.paintImageMaskXObjectRepeat, OPS.paintSolidColorImageMask]);
  const ends = new Set<number>([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke, OPS.endPath]);
  try {
    for (let n = 1; n <= doc.numPages; n += 1) {
      signal?.throwIfAborted();
      const page = await doc.getPage(n); const { width, height, transform } = page.getViewport({ scale: 1 }); const now = place(`Page ${n}`); now.size = [width, height]; const whole = { x0: 0, y0: 0, x1: width, y1: height };
      for (const i of (await page.getTextContent()).items) {
        if (!('str' in i) || !i.str.trim()) continue; const t = Util.transform(transform, i.transform) as number[]; const size = Math.hypot(t[2], t[3]);
        if (t[4] > width || t[4] + Math.max(i.width, size) < 0 || t[5] < 0 || t[5] - size > height) continue; if (i.dir === 'rtl') now.reversed = true; now.texts.push(i.str);
      }
      const { fnArray, argsArray } = await page.getOperatorList(); let m = transform as number[]; let clip: Box = whole; let path: Box | null = null; let cut = false; const stack: Array<[number[], Box]> = []; const found: Box[] = [];
      const boxOf = (a: number, b: number, c: number, d: number): Box => { const p = [[a, b], [c, b], [a, d], [c, d]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]); return { x0: Math.min(...p.map((q) => q[0])), x1: Math.max(...p.map((q) => q[0])), y0: Math.min(...p.map((q) => q[1])), y1: Math.max(...p.map((q) => q[1])) }; };
      fnArray.forEach((fn, i) => {
        const a = argsArray[i];
        if (fn === OPS.save || fn === OPS.beginAnnotation) stack.push([m, clip]);
        if (fn === OPS.restore || fn === OPS.endAnnotation) { const s = stack.pop(); if (s) [m, clip] = s; }
        else if (fn === OPS.transform) m = Util.transform(m, a) as number[];
        else if (fn === OPS.beginAnnotation) { m = Util.transform(transform as number[], a[2]) as number[]; m = Util.transform(m, a[3]) as number[]; clip = whole; }
        else if (fn === OPS.paintFormXObjectBegin) { stack.push([m, clip]); if (Array.isArray(a[0]) && a[0].length === 6) m = Util.transform(m, a[0]) as number[]; if (a[1]) clip = meet(clip, boxOf(a[1][0], a[1][1], a[1][2], a[1][3])); }
        else if (fn === OPS.paintFormXObjectEnd) { const s = stack.pop(); if (s) [m, clip] = s; }
        else if (fn === OPS.constructPath) { const b = a[2] as number[] | undefined; if (b && Number.isFinite(b[0])) { const more = boxOf(b[0], b[1], b[2], b[3]); path = path ? join(path, more) : more; } }
        else if (fn === OPS.clip || fn === OPS.eoClip) cut = true;
        else if (images.has(fn)) { const b = meet(boxOf(0, 0, 1, 1), clip); if (b.x1 - b.x0 >= 4 && b.y1 - b.y0 >= 4) found.push(b); }
        if (cut && fn !== OPS.clip && fn !== OPS.eoClip) { if (path) clip = meet(clip, path); cut = false; path = null; }
        if (ends.has(fn)) path = null;
      });
      now.pictures = found.length;
      // A picture is often saved in strips. Pieces that touch count as one.
      const merged: Box[] = []; for (const f of found) { let b = f; for (let i = merged.length - 1; i >= 0; i -= 1) { const o = merged[i]; if (o.x0 < b.x1 + 1 && o.x1 > b.x0 - 1 && o.y0 < b.y1 + 1 && o.y1 > b.y0 - 1) { b = join(o, b); merged.splice(i, 1); } } merged.push(b); }
      now.boxes = merged; places.push(now); page.cleanup(); if (n % 8 === 0) await new Promise((r) => { setTimeout(r); });
    }
    return { places, things: [], faults: places.length ? [] : ['The PDF has no pages.'], edges: '' };
  } catch (e) { if (signal?.aborted) throw e; return broken('A page of the PDF is damaged.'); } finally { void doc.destroy(); }
}
