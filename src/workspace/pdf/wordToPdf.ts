/**
 * Word to PDF on the person's own device. The browser lays the document out with fonts that match
 * Word's, then every word, line and picture is copied to the same place in a real PDF, so the text
 * can still be searched and copied.
 */
import fontkit from '@pdf-lib/fontkit';
import { renderAsync } from 'docx-preview';
import JSZip from 'jszip';
import { PDFDocument, PDFHexString, PDFImage, PDFName, PDFPage, PDFString, rgb, setCharacterSqueeze, type RGB } from 'pdf-lib';
import { FontShelf, cssName, faceKey, familyFor, subsetOf, type Face } from './fonts';

const PT = 72 / 96;
const PAGE_MARK = '\uE001'; const COUNT_MARK = '\uE002';
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

type Look = { face: Omit<Face, 'subset'>; size: number; colour: RGB; css: string; paint: string; underline: boolean; strike: boolean; link: string; heading: boolean; upper: boolean };
type Word = { x: number; top: number; bottom: number; width: number; text: string; look: Look };
type Box = { x: number; top: number; bottom: number; width: number; fill?: RGB; edges: Array<{ side: 'top' | 'right' | 'bottom' | 'left'; width: number; colour: RGB }> };
type Pic = { x: number; top: number; bottom: number; width: number; img: HTMLImageElement; crop: number[] };
/** A line under or through words, drawn in one piece so it doesn't break at every space. */
type Rule = { x: number; top: number; bottom: number; width: number; look: Look };
type Layer = { words: Word[]; boxes: Box[]; pics: Pic[]; rules: Rule[] };
type Sheet = { width: number; height: number; flow: Layer; header?: Layer; footer?: Layer; footerTop: number; top: number; bottom: number; column?: { left: number; step: number } };

/**
 * The file's settings are turned into CSS to lay it out. A file made to do harm could hide a web address in,
 * say, a colour, and that site would be told when the file is opened. Without these characters no setting
 * can load anything or add rules of its own.
 */
async function disarm(zip: JSZip) {
  // What drawings use for their own shapes and colours. These can't load anything.
  const harmless = /\burl\(#[\w.-]+\)|\b(?:matrix|translate|scale|rotate|skewX|skewY|rgba?)\([\d\s.,%eE+-]*\)/g;
  await Promise.all(Object.values(zip.files).map(async (part) => {
    if (part.dir) return;
    // Any name can hide settings, so look inside: only text that starts with a tag is read as settings.
    const start = new TextDecoder().decode((await part.async('uint8array')).subarray(0, 200)).replace(/^\uFEFF/, '');
    if (!/^\s*(<|$)/.test(start)) return;
    const source = (await part.async('string')).replace(/^\uFEFF/, '').trimStart();
    const xml = new DOMParser().parseFromString(source, 'application/xml');
    if (xml.querySelector('parsererror')) { zip.remove(part.name); return; }
    let changed = false;
    for (const e of xml.getElementsByTagName('*')) {
      if (e.localName === 'Relationship') continue; // where links and pictures lead; never used as a setting
      for (const a of Array.from(e.attributes)) {
        if (a.localName === 'instr' || a.name.startsWith('xmlns')) continue;
        const clean = e.localName === 'lvlText' ? a.value.replace(/["\\\n\r\f]/g, '') : a.value.replace(a.localName === 'style' ? /[\\(){}@]/g : /[\\(){}@;]/g, '');
        if (clean !== a.value && /[\\(){}@;"\n\r\f]/.test(a.value.replace(harmless, ''))) { a.value = clean; changed = true; }
      }
      if (/^(align|posOffset|pct\w+)$/.test(e.localName) && /[^\w.%-]/.test(e.textContent!)) { e.textContent = e.textContent!.replace(/[^\w.%-]/g, ''); changed = true; }
    }
    if (changed) zip.file(part.name, new XMLSerializer().serializeToString(xml));
  }));
  if (!zip.file('word/document.xml')) throw new Error('This Word file can’t be read. It may be damaged.');
}

/** Word keeps the last page number it printed. Swap it for a mark we can fill in on each page. */
async function markPageNumbers(zip: JSZip) {
  for (const name of Object.keys(zip.files).filter((n) => /^word\/(header|footer)\d*\.xml$/.test(n))) {
    const xml = new DOMParser().parseFromString(await zip.file(name)!.async('string'), 'application/xml');
    const run = (mark: string, like: Element | null) => {
      const r = xml.createElementNS(W, 'w:r');
      const style = like?.getElementsByTagNameNS(W, 'rPr')[0];
      if (style) r.appendChild(style.cloneNode(true));
      const t = xml.createElementNS(W, 'w:t'); t.textContent = mark; r.appendChild(t);
      return r;
    };
    const markFor = (code: string) => (/^\s*PAGE\b/i.test(code) ? PAGE_MARK : /^\s*(NUMPAGES|SECTIONPAGES)\b/i.test(code) ? COUNT_MARK : '');
    for (const f of [...xml.getElementsByTagNameNS(W, 'fldSimple')]) {
      const mark = markFor(f.getAttributeNS(W, 'instr') ?? '');
      if (mark) f.replaceWith(run(mark, f.getElementsByTagNameNS(W, 'r')[0] ?? null));
    }
    for (const p of [...xml.getElementsByTagNameNS(W, 'p')]) {
      let code: string | null = null; let result = false; let field: Element[] = [];
      for (const r of [...p.getElementsByTagNameNS(W, 'r')]) {
        const type = r.getElementsByTagNameNS(W, 'fldChar')[0]?.getAttributeNS(W, 'fldCharType');
        if (type === 'begin') { code = ''; result = false; field = [r]; continue; }
        if (code === null) continue;
        field.push(r);
        if (!result) code += r.getElementsByTagNameNS(W, 'instrText')[0]?.textContent ?? '';
        if (type === 'separate') result = true;
        if (type === 'end') {
          const mark = markFor(code);
          if (mark) { r.after(run(mark, field.find((x) => x.getElementsByTagNameNS(W, 'rPr')[0]) ?? null)); field.forEach((x) => x.remove()); }
          code = null;
        }
      }
    }
    zip.file(name, new XMLSerializer().serializeToString(xml));
  }
}

const colourOf = (css: string): RGB | null => {
  const m = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(css);
  return !m || m[4] === '0' ? null : rgb(Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255);
};

/* Word's Symbol and Wingdings letters, as the ordinary characters they look like. */
const SIGNS: Record<string, string> = { b7: '•', a7: '▪', a8: '▪', d8: '›', fc: '✓', fb: '✗', '6f': '□', '71': '□', a3: '□', fe: '☑', '76': '❖', e0: '→', f0: '→', '2d': '-', ae: '®', d3: '©', d4: '™', b3: '≥', ce: '∈', b1: '±', b4: '×' };
const plain = (text: string, font: string) => text.replace(/[\uF020-\uF0FF]/g, (c) => SIGNS[(c.charCodeAt(0) & 0xff).toString(16)] ?? '•')
  .replace(/./gu, (c) => (/symbol|wingdings/i.test(font) && /[\u0020-\u00FF]/.test(c) && c !== ' ' ? SIGNS[c.charCodeAt(0).toString(16)] ?? c : c));

const roman = (n: number) => [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((s, [v, r]) => { while (n >= (v as number)) { s += r; n -= v as number; } return s; }, '');
const letters = (n: number) => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(97 + ((n - 1) % 26)) + s; return s; };
const counted = (n: number, style: string) => (style === 'lower-roman' ? roman(n) : style === 'upper-roman' ? roman(n).toUpperCase() : /lower-(alpha|latin)/.test(style) ? letters(n) : /upper-(alpha|latin)/.test(style) ? letters(n).toUpperCase() : style === 'decimal-leading-zero' ? String(n).padStart(2, '0') : style === 'none' ? '' : String(n));

/** Bullets and list numbers exist only as decoration in the browser. Make them real text. */
function writeListNumbers(root: Element) {
  const counters = new Map<string, number>();
  const pairs = (css: string) => [...css.matchAll(/([\w-]+)\s+(-?\d+)/g)].map((m) => [m[1], Number(m[2])] as const);
  // Footnotes are numbered by the browser too.
  for (const list of root.querySelectorAll('ol')) {
    [...list.children].forEach((item, i) => { const n = document.createElement('span'); n.textContent = `${i + 1}  `; (item.querySelector('p') ?? item).prepend(n); });
  }
  const found: Array<{ p: HTMLElement; text: string; font: string; style: string; hang: number }> = [];
  for (const el of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
    const cs = getComputedStyle(el);
    if (cs.counterReset !== 'none') pairs(cs.counterReset).forEach(([k, v]) => counters.set(k, v));
    if (cs.counterSet !== 'none') pairs(cs.counterSet).forEach(([k, v]) => counters.set(k, v));
    if (el.localName !== 'p') continue;
    const b = getComputedStyle(el, '::before');
    if (!b.content || b.content === 'none' || b.content === 'normal') continue;
    if (b.counterIncrement !== 'none') pairs(b.counterIncrement).forEach(([k, v]) => counters.set(k, (counters.get(k) ?? 0) + v));
    let text = '';
    for (const m of b.content.matchAll(/"((?:[^"\\]|\\.)*)"|counter\(([\w-]+)(?:,\s*([\w-]+))?\)/g)) text += m[2] ? counted(counters.get(m[2]) ?? 0, m[3] ?? 'decimal') : m[1].replace(/\\([0-9a-f]{1,6})\s?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/\\(.)/g, '$1');
    // Unless the list says otherwise, a number looks like the words after it.
    const words = textNodes(el).find((n) => n.nodeValue!.trim())?.parentElement;
    const like = words ? getComputedStyle(words) : cs;
    const own = <K extends 'fontFamily' | 'fontSize' | 'color'>(k: K) => (b[k] === cs[k] ? like[k] : b[k]);
    found.push({ p: el as HTMLElement, text: text.replace(/\t/g, ''), hang: Math.max(0, -parseFloat(cs.textIndent) || 0), font: own('fontFamily'), style: `display:inline-block;text-indent:0;white-space:pre;font-size:${own('fontSize')};font-weight:${b.fontWeight};font-style:${b.fontStyle};color:${own('color')}` });
  }
  for (const { p, text, hang, font, style } of found) {
    const span = document.createElement('span');
    span.style.cssText = `${style};min-width:${hang}px;padding-right:${hang ? 0 : 6}px`;
    span.style.fontFamily = font;
    span.textContent = plain(text, font).replace(/^[●▪■◆❖›]/, '•'); // a bullet people can copy and search
    p.classList.add('is-numbered');
    p.prepend(span);
  }
}

const textNodes = (root: Element) => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const out: Text[] = []; while (w.nextNode()) if (w.currentNode.nodeValue) out.push(w.currentNode as Text); return out; };

/** Use our matching fonts everywhere, and list which files are needed. */
function chooseFonts(root: Element): { faces: Face[]; strange: number; letters: number } {
  const faces = new Map<string, Face>(); let strange = 0; let all = 0;
  const styles = textNodes(root).filter((n) => n.nodeValue!.trim()).map((n) => { const el = n.parentElement!; const cs = getComputedStyle(el); return { n, el, font: cs.fontFamily, bold: Number(cs.fontWeight) >= 600, italic: cs.fontStyle !== 'normal' }; });
  for (const { n, el, font, bold, italic } of styles) {
    if (/symbol|wingdings|[\uF020-\uF0FF]/i.test(font + n.nodeValue)) n.nodeValue = plain(n.nodeValue!, font);
    const family = familyFor(font);
    el.style.setProperty('font-family', `"${cssName(family)}", sans-serif`, 'important');
    for (const c of n.nodeValue!) {
      if (/\s/.test(c) || c === PAGE_MARK || c === COUNT_MARK) continue;
      all += 1;
      const subset = subsetOf(family, c);
      if (!subset) { if (/\p{L}/u.test(c)) strange += 1; continue; }
      const f = { family, subset, bold, italic };
      faces.set(faceKey(f), f);
    }
    const digits = { family, subset: 'latin', bold, italic };
    faces.set(faceKey(digits), digits);
  }
  return { faces: [...faces.values()], strange, letters: all };
}

function lookOf(el: HTMLElement, stop: Element, cache: Map<Element, Look>): Look {
  const known = cache.get(el);
  if (known) return known;
  const cs = getComputedStyle(el);
  let underline = false; let strike = false; let link = ''; let heading = false;
  for (let e: Element | null = el; e && e !== stop; e = e.parentElement) {
    const line = getComputedStyle(e).textDecorationLine;
    underline ||= line.includes('underline'); strike ||= line.includes('line-through');
    if (e.localName === 'a' && /^(https?|mailto):/i.test(e.getAttribute('href') ?? '')) link = e.getAttribute('href')!;
    if (e.localName === 'p') { heading = /heading|title/i.test(e.className); break; }
  }
  const look: Look = {
    face: { family: familyFor(cs.fontFamily.replace('office-', '')), bold: Number(cs.fontWeight) >= 600, italic: cs.fontStyle !== 'normal' },
    size: parseFloat(cs.fontSize), colour: colourOf(cs.color) ?? rgb(0, 0, 0), paint: cs.color, css: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`,
    underline, strike, link, heading, upper: cs.textTransform === 'uppercase' || cs.fontVariantCaps.includes('small-caps'),
  };
  cache.set(el, look);
  return look;
}

/** Everything drawn inside `root`, measured from the corner of its page. */
function read(root: Element, origin: DOMRect, cache: Map<Element, Look>): Layer {
  const layer: Layer = { words: [], boxes: [], pics: [], rules: [] };
  const range = document.createRange();
  for (const node of textNodes(root)) {
    const value = node.nodeValue!;
    const look = lookOf(node.parentElement!, root, cache);
    if ((look.underline || look.strike) && !node.parentElement!.closest('.docx-tab-stop[style*="underline"]')) {
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (r.width) layer.rules.push({ x: r.left - origin.left, top: r.top - origin.top, bottom: r.bottom - origin.top, width: r.width, look });
    }
    if (!value.trim()) continue;
    for (const m of value.matchAll(/\S+/g)) {
      const add = (from: number, to: number) => {
        range.setStart(node, from); range.setEnd(node, to);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        if (!rects.length) return;
        // A long word that wraps is placed letter by letter.
        if (rects.length > 1 && to - from > 1 && rects.some((r) => Math.abs(r.top - rects[0].top) > 2)) {
          let i = from; for (const c of value.slice(from, to)) { add(i, i + c.length); i += c.length; }
          return;
        }
        const r = range.getBoundingClientRect();
        const words = value.slice(from, to);
        layer.words.push({ x: r.left - origin.left, top: r.top - origin.top, bottom: r.bottom - origin.top, width: r.width, text: look.upper ? words.toUpperCase() : words, look });
      };
      add(m.index, m.index + m[0].length);
    }
  }
  for (const el of root.querySelectorAll<HTMLElement>('*')) {
    if (el instanceof HTMLImageElement) {
      const r = el.getBoundingClientRect();
      const crop = (/inset\(([^)]+)\)/.exec(getComputedStyle(el).clipPath)?.[1] ?? '').split(/\s+/).map((v) => parseFloat(v) / 100 || 0);
      if (r.width && r.height) layer.pics.push({ x: r.left - origin.left, top: r.top - origin.top, bottom: r.bottom - origin.top, width: r.width, img: el, crop: [crop[0] ?? 0, crop[1] ?? crop[0] ?? 0, crop[2] ?? crop[0] ?? 0, crop[3] ?? crop[1] ?? crop[0] ?? 0] });
      continue;
    }
    const cs = getComputedStyle(el);
    const fill = colourOf(cs.backgroundColor) ?? undefined;
    const edges = (['Top', 'Right', 'Bottom', 'Left'] as const).flatMap((s) => {
      const width = parseFloat(cs[`border${s}Width`]); const colour = colourOf(cs[`border${s}Color`]);
      return width > 0 && colour && !/none|hidden/.test(cs[`border${s}Style`]) ? [{ side: s.toLowerCase() as 'top', width, colour }] : [];
    });
    const leader = el.classList.contains('docx-tab-stop') && cs.textDecorationLine.includes('underline');
    if (!fill && !edges.length && !leader) continue;
    for (const r of cs.display === 'inline' ? el.getClientRects() : [el.getBoundingClientRect()]) {
      if (!r.width || !r.height) continue;
      layer.boxes.push({ x: r.left - origin.left, top: r.top - origin.top, bottom: r.bottom - origin.top, width: r.width, fill, edges: leader ? [{ side: 'bottom', width: 0.5, colour: rgb(0.45, 0.45, 0.45) }] : edges });
    }
  }
  return layer;
}

/** Where each page starts. Lines, table rows and pictures are not cut in half when they fit on a page. */
function pageStarts(sheet: Sheet): number[] {
  const room = sheet.bottom - sheet.top;
  const { words, pics } = sheet.flow;
  const parts = [...words.map((w) => { const trim = (w.bottom - w.top) * 0.16; return { top: w.top + trim, bottom: w.bottom - trim, edge: w.top, heading: w.look.heading }; }), ...pics.map((p) => ({ top: p.top, bottom: p.bottom, edge: p.top, heading: false }))].sort((a, b) => a.top - b.top);
  const lines: typeof parts = [];
  for (const p of parts) {
    const last = lines[lines.length - 1];
    if (last && p.top < last.bottom && p.bottom - last.top < room) { last.bottom = Math.max(last.bottom, p.bottom); last.edge = Math.min(last.edge, p.edge); last.heading &&= p.heading; }
    else lines.push({ ...p });
  }
  const starts = [sheet.top];
  lines.forEach((line, i) => {
    const start = starts[starts.length - 1];
    if (line.bottom <= start + room || line.edge <= start) return;
    // A heading goes over to the next page together with the text it belongs to.
    let first = i;
    while (first > 0 && lines[first - 1].heading && lines[first - 1].edge > start + room * 0.3) first -= 1;
    starts.push(Math.max(start + 1, lines[first].edge - 1));
  });
  return starts;
}

class Painter {
  private images = new Map<string, Promise<PDFImage | null>>();
  missing = 0;
  constructor(private doc: PDFDocument, private shelf: FontShelf, private ratios = new Map<string, number>()) {}

  /** How far below the top of the line the letters sit. */
  private baseline(look: Look) {
    let ratio = this.ratios.get(look.css);
    if (ratio === undefined) {
      const g = document.createElement('canvas').getContext('2d')!; g.font = look.css;
      const m = g.measureText('Hg'); ratio = m.fontBoundingBoxAscent / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent);
      this.ratios.set(look.css, ratio);
    }
    return ratio;
  }

  private async image(pic: Pic): Promise<PDFImage | null> {
    const { img, crop } = pic;
    const key = `${img.src}|${crop}`;
    if (!this.images.has(key)) {
      this.images.set(key, (async () => {
        if (!img.naturalWidth) { this.missing += 1; return null; }
        const data = await (await fetch(img.src)).arrayBuffer();
        const head = new Uint8Array(data, 0, 3);
        if (!crop.some(Boolean) && head[0] === 0xff && head[1] === 0xd8) try { return await this.doc.embedJpg(data); } catch { /* draw it instead */ }
        const [t, r, b, l] = crop;
        const sw = img.naturalWidth * (1 - l - r); const sh = img.naturalHeight * (1 - t - b);
        const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(sw)), height: Math.max(1, Math.round(sh)) });
        c.getContext('2d')!.drawImage(img, img.naturalWidth * l, img.naturalHeight * t, sw, sh, 0, 0, c.width, c.height);
        return this.doc.embedPng(c.toDataURL('image/png'));
      })());
    }
    return this.images.get(key)!;
  }

  private async pictureOf(word: Word) {
    const s = 4; const h = word.bottom - word.top;
    const c = Object.assign(document.createElement('canvas'), { width: Math.ceil(word.width * s) + 8, height: Math.ceil(h * s) });
    const g = c.getContext('2d')!; g.scale(s, s); g.font = word.look.css; g.fillStyle = word.look.paint; g.fillText(word.text, 1, h * this.baseline(word.look));
    return this.doc.embedPng(c.toDataURL('image/png'));
  }

  /** `shift` moves the layer up; only what lies between `from` and `to` on the page is drawn. */
  async paint(page: PDFPage, layer: Layer, { shift, from, to, number, count }: { shift: number; from: number; to: number; number: number; count: number }) {
    const H = page.getHeight();
    const Y = (px: number) => H - (px - shift) * PT;
    const here = (top: number, bottom: number) => bottom - shift > from + 0.5 && top - shift < to - 0.5;
    const clamp = (px: number) => Math.min(to + shift, Math.max(from + shift, px));
    for (const b of layer.boxes) if (b.fill && here(b.top, b.bottom)) page.drawRectangle({ x: b.x * PT, y: Y(clamp(b.bottom)), width: b.width * PT, height: (clamp(b.bottom) - clamp(b.top)) * PT, color: b.fill });
    for (const p of layer.pics) {
      const [t, r, b, l] = p.crop; const h = p.bottom - p.top;
      if (!here(p.top + h / 2 - 1, p.top + h / 2 + 1)) continue;
      const image = await this.image(p);
      if (image) page.drawImage(image, { x: (p.x + p.width * l) * PT, y: Y(p.bottom - h * b), width: p.width * (1 - l - r) * PT, height: h * (1 - t - b) * PT });
    }
    for (const b of layer.boxes) {
      if (!b.edges.length || !here(b.top, b.bottom)) continue;
      const [x1, x2, y1, y2] = [b.x * PT, (b.x + b.width) * PT, Y(clamp(b.top)), Y(clamp(b.bottom))];
      for (const e of b.edges) {
        const line = { thickness: Math.max(0.4, e.width * PT), color: e.colour };
        if (e.side === 'top') page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y1 }, ...line });
        if (e.side === 'bottom') page.drawLine({ start: { x: x1, y: y2 }, end: { x: x2, y: y2 }, ...line });
        if (e.side === 'left') page.drawLine({ start: { x: x1, y: y1 }, end: { x: x1, y: y2 }, ...line });
        if (e.side === 'right') page.drawLine({ start: { x: x2, y: y1 }, end: { x: x2, y: y2 }, ...line });
      }
    }
    for (const r of layer.rules) {
      const middle = (r.top + r.bottom) / 2;
      if (!here(middle - 1, middle + 1)) continue;
      const size = r.look.size * PT; const base = Y(r.top + (r.bottom - r.top) * this.baseline(r.look));
      const line = { thickness: Math.max(0.5, size / 18), color: r.look.colour };
      const [x1, x2] = [r.x * PT, (r.x + r.width) * PT];
      if (r.look.underline) page.drawLine({ start: { x: x1, y: base - size * 0.12 }, end: { x: x2, y: base - size * 0.12 }, ...line });
      if (r.look.strike) page.drawLine({ start: { x: x1, y: base + size * 0.26 }, end: { x: x2, y: base + size * 0.26 }, ...line });
    }
    for (const w of layer.words) {
      const middle = (w.top + w.bottom) / 2;
      if (!here(middle - 1, middle + 1)) continue;
      const { look } = w;
      const text = w.text.split(PAGE_MARK).join(String(number)).split(COUNT_MARK).join(String(count));
      const base = Y(w.top + (w.bottom - w.top) * this.baseline(look));
      const size = look.size * PT;
      // Split where the letters live in different font files.
      const runs: Array<{ text: string; subset: string }> = [];
      for (const c of text) { const subset = subsetOf(look.face.family, c); const last = runs[runs.length - 1]; if (last?.subset === subset) last.text += c; else runs.push({ text: c, subset }); }
      if (runs.some((r) => !r.subset)) {
        const image = await this.pictureOf({ ...w, text });
        page.drawImage(image, { x: w.x * PT - 0.75, y: Y(w.bottom), width: (image.width / 4) * PT, height: (w.bottom - w.top) * PT });
      } else {
        const parts = await Promise.all(runs.map(async (r) => ({ text: r.text, font: await this.shelf.embed(this.doc, { ...look.face, subset: r.subset }) })));
        const natural = parts.reduce((n, p) => n + p.font.widthOfTextAtSize(p.text, size), 0);
        const fit = text === w.text && natural ? Math.min(1.25, Math.max(0.75, (w.width * PT) / natural)) : 1;
        const squeeze = Math.abs(fit - 1) > 0.005;
        if (squeeze) page.pushOperators(setCharacterSqueeze(fit * 100));
        let x = w.x * PT;
        parts.forEach((p, i) => { page.drawText(i === parts.length - 1 ? `${p.text} ` : p.text, { x, y: base, size, font: p.font, color: look.colour }); x += p.font.widthOfTextAtSize(p.text, size) * fit; });
        if (squeeze) page.pushOperators(setCharacterSqueeze(100));
      }
      const [x1, x2] = [w.x * PT, (w.x + w.width) * PT];
      if (look.link) page.node.addAnnot(this.doc.context.register(this.doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [x1, base - size * 0.2, x2, base + size * 0.8], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(look.link) } })));
    }
  }
}

export async function wordToPdf(file: File, onProgress?: (pct: number) => void): Promise<{ bytes: Uint8Array; pages: number; notes: string[] }> {
  const notes: string[] = [];
  let zip: JSZip;
  try { zip = await JSZip.loadAsync(await file.arrayBuffer()); if (!zip.file('word/document.xml')) throw new Error(); } catch { throw new Error('This Word file can’t be opened. It may be damaged or locked with a password.'); }
  const body = await zip.file('word/document.xml')!.async('string');
  if (/<c:chart |<dgm:|<w:txbxContent|<wps:txbx/.test(body)) notes.push('This document has a chart, diagram or text box, which may look different here. Check the PDF before you send it.');
  if (/<w:footnoteReference /.test(body)) notes.push('Footnotes are placed at the end of their section instead of at the foot of each page.');
  const [title] = [/<dc:title>([^<]*)<\/dc:title>/.exec(await zip.file('docProps/core.xml')?.async('string') ?? '')?.[1]?.trim()];
  await markPageNumbers(zip);
  // Some programs write a bare tab character where Word writes a tab.
  if (body.includes('\t')) zip.file('word/document.xml', body.replace(/<w:t(?: [^>]*)?>[^<]*\t[^<]*<\/w:t>/g, (t) => t.replace(/\t/g, '</w:t><w:tab/><w:t xml:space="preserve">')));
  // Word's usual distance between tab stops, for files that don't say.
  const settings = await zip.file('word/settings.xml')?.async('string');
  if (settings && !settings.includes('w:defaultTabStop')) zip.file('word/settings.xml', settings.replace('</w:settings>', '<w:defaultTabStop w:val="720"/></w:settings>'));
  onProgress?.(10);

  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'all:initial;position:fixed;left:-20000px;top:0;width:1600px;visibility:visible;pointer-events:none;contain:layout style;';
  const shadow = host.attachShadow({ mode: 'closed' }); // the site's own styles can't leak in
  const styles = document.createElement('div'); const stage = document.createElement('div');
  stage.style.cssText = 'font-family:"Times New Roman";font-size:10pt;color:#000;text-align:left;';
  const extra = document.createElement('style');
  extra.textContent = ':where(.docx td){padding-left:5.4pt;padding-right:5.4pt} .docx footer{min-height:0!important} .docx ol{list-style:none;margin:12pt 0 0;padding:4pt 0 0;border-top:.5pt solid #888} .docx sup,.docx sub{font-size:65%;line-height:0} .docx,.docx *{hyphens:manual!important} p.is-numbered::before{content:none!important} section.docx{overflow:visible!important;flex:none}';
  shadow.append(styles, extra, stage);
  document.body.appendChild(host);
  const shelf = new FontShelf();
  try {
    await disarm(zip);
    const packed = await zip.generateAsync({ type: 'blob' });
    const layOut = async () => {
      await renderAsync(packed, stage, styles, { ignoreFonts: true, experimental: true, renderAltChunks: false, ignoreLastRenderedPageBreak: true, breakPages: true }).catch(() => { throw new Error('This Word file can’t be read. It may be damaged.'); });
      const page = stage.querySelector('.docx-wrapper');
      if (!page) throw new Error('This Word file is empty.');
      writeListNumbers(page);
      return { wrapper: page, ...chooseFonts(page) };
    };
    const first = await layOut();
    const { faces, strange, letters: total } = first;
    let { wrapper } = first;
    if (strange > 20 && strange > total * 0.03) throw new Error('This document uses an alphabet our on-device converter can’t write yet, such as Arabic, Chinese or Hindi. Save it as .doc or .odt and add that file instead: our server converts those.');
    await shelf.show(faces);
    // The reader measures tab stops half a second after it draws, so draw once more now the letters have their real width.
    const tabs = Boolean(wrapper.querySelector('.docx-tab-stop'));
    if (tabs) ({ wrapper } = await layOut());
    await Promise.all([...wrapper.querySelectorAll('img')].map((i) => i.decode().catch(() => {})));
    if (tabs) await new Promise((r) => { setTimeout(r, 600); });
    onProgress?.(40);

    const cache = new Map<Element, Look>();
    const sheets = [...wrapper.querySelectorAll<HTMLElement>(':scope > section')].map((section): Sheet => {
      const cs = getComputedStyle(section);
      const width = parseFloat(cs.width); const height = parseFloat(cs.minHeight) || width * Math.SQRT2;
      const header = section.querySelector<HTMLElement>(':scope > header'); const footer = section.querySelector<HTMLElement>(':scope > footer');
      const articles = [...section.querySelectorAll<HTMLElement>(':scope > article')];
      const padBottom = parseFloat(cs.paddingBottom);
      const footGap = footer ? padBottom + parseFloat(getComputedStyle(footer).marginBottom) : 0;
      const bottom = height - Math.max(padBottom, footer ? footGap + footer.getBoundingClientRect().height : 0);
      const start = () => articles[0].getBoundingClientRect().top - section.getBoundingClientRect().top;
      let column: Sheet['column'];
      const columns = articles.filter((a) => Number(getComputedStyle(a).columnCount) > 1);
      if (columns.length && articles.length === 1) {
        const a = articles[0]; const gap = parseFloat(getComputedStyle(a).columnGap) || 0;
        a.style.columnFill = 'auto'; a.style.height = `${bottom - start()}px`; a.style.flex = 'none';
        column = { left: a.getBoundingClientRect().left - section.getBoundingClientRect().left, step: a.getBoundingClientRect().width + gap };
      } else columns.forEach((a) => { a.style.columnCount = '1'; });
      const origin = section.getBoundingClientRect();
      const flow: Layer = { words: [], boxes: [], pics: [], rules: [] };
      for (const part of [...section.children].filter((c) => c !== header && c !== footer)) { const l = read(part, origin, cache); flow.words.push(...l.words); flow.boxes.push(...l.boxes); flow.pics.push(...l.pics); flow.rules.push(...l.rules); }
      const footerBox = footer?.getBoundingClientRect();
      return {
        width, height, flow, top: start(), bottom, column,
        header: header ? read(header, origin, cache) : undefined,
        footer: footer ? read(footer, new DOMRect(origin.left, footerBox!.top, origin.width, 0), cache) : undefined,
        footerTop: height - footGap - (footerBox?.height ?? 0),
      };
    });

    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    doc.setTitle(title || file.name.replace(/\.[^.]+$/, ''), { showInWindowTitleBar: true });
    const lang = /<w:lang [^>]*w:val="([\w-]+)"/.exec(await zip.file('word/styles.xml')?.async('string') ?? '')?.[1];
    if (lang) doc.catalog.set(PDFName.of('Lang'), PDFHexString.fromText(lang));

    const plans = sheets.flatMap((sheet) => {
      if (!sheet.column) return pageStarts(sheet).map((start, i, all) => ({ sheet, layer: sheet.flow, start, end: all[i + 1] }));
      const { left, step } = sheet.column;
      const at = (x: number) => Math.max(0, Math.floor((x - left + 1) / step));
      const last = Math.max(0, ...sheet.flow.words.map((w) => at(w.x)));
      const pick = <T extends { x: number }>(list: T[], n: number) => list.filter((o) => at(o.x) === n).map((o) => ({ ...o, x: o.x - n * step }));
      return Array.from({ length: last + 1 }, (_, n) => ({ sheet, layer: { words: pick(sheet.flow.words, n), boxes: pick(sheet.flow.boxes, n), pics: pick(sheet.flow.pics, n), rules: pick(sheet.flow.rules, n) }, start: sheet.top, end: undefined as number | undefined }));
    });
    const painter = new Painter(doc, shelf);
    for (const [i, { sheet, layer, start, end }] of plans.entries()) {
      const page = doc.addPage([sheet.width * PT, sheet.height * PT]);
      const both = { number: i + 1, count: plans.length };
      if (sheet.header) await painter.paint(page, sheet.header, { shift: 0, from: 0, to: sheet.height, ...both });
      await painter.paint(page, layer, { shift: start - sheet.top, from: start === sheet.top ? 0 : sheet.top, to: end === undefined ? sheet.height : Math.min(sheet.bottom + 2, sheet.top + end - start), ...both });
      if (sheet.footer) await painter.paint(page, sheet.footer, { shift: -sheet.footerTop, from: 0, to: sheet.height, ...both });
      onProgress?.(40 + Math.round(((i + 1) / plans.length) * 55));
    }
    if (painter.missing) notes.push(`${painter.missing === 1 ? 'One picture is' : `${painter.missing} pictures are`} in an old Windows format (WMF or EMF) this browser can’t draw, so ${painter.missing === 1 ? 'it was' : 'they were'} left out.`);
    return { bytes: await doc.save(), pages: plans.length, notes };
  } finally {
    stage.querySelectorAll('img').forEach((i) => { if (i.src.startsWith('blob:')) URL.revokeObjectURL(i.src); });
    host.remove();
    shelf.clear();
  }
}
