/**
 * Turns what the browser has laid out into a real PDF: every word, line and picture is copied to the same
 * place on the page, so the text can still be searched and copied. Word files, spreadsheets and emails share it.
 */
import { PDFDocument, PDFImage, PDFPage, PDFString, rgb, setCharacterSqueeze, type RGB } from 'pdf-lib';
import { FontShelf, cssName, faceKey, familyFor, subsetOf, type Face } from './fonts';

export const PT = 72 / 96;
export const PAGE_MARK = '\uE001'; export const COUNT_MARK = '\uE002';

export type Look = { face: Omit<Face, 'subset'>; size: number; colour: RGB; css: string; paint: string; underline: boolean; strike: boolean; link: string; heading: boolean; upper: boolean };
type Word = { x: number; top: number; bottom: number; width: number; text: string; look: Look; /** The next piece belongs to the same word, in another style. */ glued?: boolean };
type Box = { x: number; top: number; bottom: number; width: number; fill?: RGB; edges: Array<{ side: 'top' | 'right' | 'bottom' | 'left'; width: number; colour: RGB }> };
type Pic = { x: number; top: number; bottom: number; width: number; img: HTMLImageElement; crop: number[] };
/** A line under or through words, drawn in one piece so it doesn't break at every space. */
type Rule = { x: number; top: number; bottom: number; width: number; look: Look };
export type Layer = { words: Word[]; boxes: Box[]; pics: Pic[]; rules: Rule[]; /** Table rows that should stay in one piece. */ keeps?: Array<{ top: number; bottom: number }> };
export type Sheet = { width: number; height: number; flow: Layer; header?: Layer; footer?: Layer; footerTop: number; top: number; bottom: number; column?: { left: number; step: number } };

const colourOf = (css: string): RGB | null => {
  const m = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(css);
  return !m || m[4] === '0' ? null : rgb(Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255);
};

/* Word's Symbol and Wingdings letters, as the ordinary characters they look like. */
const SIGNS: Record<string, string> = { b7: '•', a7: '▪', a8: '▪', d8: '›', fc: '✓', fb: '✗', '6f': '□', '71': '□', a3: '□', fe: '☑', '76': '❖', e0: '→', f0: '→', '2d': '-', ae: '®', d3: '©', d4: '™', b3: '≥', ce: '∈', b1: '±', b4: '×' };
export const plain = (text: string, font: string) => text.replace(/[\uF020-\uF0FF]/g, (c) => SIGNS[(c.charCodeAt(0) & 0xff).toString(16)] ?? '•')
  .replace(/./gu, (c) => (/symbol|wingdings/i.test(font) && /[\u0020-\u00FF]/.test(c) && c !== ' ' ? SIGNS[c.charCodeAt(0).toString(16)] ?? c : c));

export const textNodes = (root: Element) => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const out: Text[] = []; while (w.nextNode()) if (w.currentNode.nodeValue) out.push(w.currentNode as Text); return out; };

/** Use our matching fonts everywhere, and list which files are needed. */
export function chooseFonts(root: Element): { faces: Face[]; strange: number; letters: number } {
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

export function lookOf(el: HTMLElement, stop: Element, cache: Map<Element, Look>): Look {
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
export function read(root: Element, origin: DOMRect, cache: Map<Element, Look>): Layer {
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
      const last = layer.words[layer.words.length - 1]; const count = layer.words.length;
      add(m.index, m.index + m[0].length);
      const first = layer.words[count]; if (last && first && m.index === 0 && Math.abs(first.x - last.x - last.width) < 0.6 && Math.abs(first.bottom - last.bottom) < (first.bottom - first.top) * 0.4) last.glued = true;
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
export function pageStarts(sheet: Pick<Sheet, 'flow' | 'top' | 'bottom'>, /** Room taken by what is repeated at the top of every next page. */ repeat = 0): number[] {
  const { words, pics, keeps = [] } = sheet.flow;
  const full = sheet.bottom - sheet.top;
  let room = full;
  const parts = [...words.map((w) => { const trim = (w.bottom - w.top) * 0.16; return { top: w.top + trim, bottom: w.bottom - trim, edge: w.top, heading: w.look.heading }; }), ...pics.map((p) => ({ top: p.top, bottom: p.bottom, edge: p.top, heading: false })), ...keeps.filter((k) => k.bottom - k.top < full - repeat).map((k) => ({ top: k.top + 0.6, bottom: k.bottom - 0.6, edge: k.top, heading: false }))].sort((a, b) => a.top - b.top);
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
    starts.push(Math.max(start + 1, lines[first].edge - (keeps.length ? 0 : 1)));
    room = full - repeat;
  });
  return starts;
}

export class Painter {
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
        parts.forEach((p, i) => { page.drawText(i === parts.length - 1 && !w.glued ? `${p.text} ` : p.text, { x, y: base, size, font: p.font, color: look.colour }); x += p.font.widthOfTextAtSize(p.text, size) * fit; });
        if (squeeze) page.pushOperators(setCharacterSqueeze(100));
      }
      const [x1, x2] = [w.x * PT, (w.x + w.width) * PT];
      if (look.link) page.node.addAnnot(this.doc.context.register(this.doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [x1, base - size * 0.2, x2, base + size * 0.8], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(look.link) } })));
    }
  }
}

/** A place off the screen to lay things out, where the site's own styles can't leak in. */
export function openStage(font: string) {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'all:initial;position:fixed;left:-20000px;top:0;width:1600px;visibility:visible;pointer-events:none;contain:layout style;';
  const shadow = host.attachShadow({ mode: 'closed' });
  const stage = document.createElement('div');
  stage.style.cssText = font;
  document.body.appendChild(host);
  return { shadow, stage, close: () => { stage.querySelectorAll('img').forEach((i) => { if (i.src.startsWith('blob:')) URL.revokeObjectURL(i.src); }); host.remove(); } };
}
