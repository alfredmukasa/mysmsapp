/** Word to PDF on the person's own device. The browser lays the document out with fonts that match Word's; paper.ts makes the PDF. */
import fontkit from '@pdf-lib/fontkit';
import { renderAsync } from 'docx-preview';
import type JSZip from 'jszip';
import { openZip, TooLarge } from '../office/unzip';
import { PDFDocument, PDFHexString, PDFName } from 'pdf-lib';
import { FontShelf } from './fonts';
import { COUNT_MARK, PAGE_MARK, PT, Painter, chooseFonts, openStage, pageStarts, plain, read, textNodes, type Layer, type Look, type Sheet } from './paper';
import type { Loss } from '../office/book';
import { markDrawings, placeDrawings } from './wordDrawings';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';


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

export async function wordToPdf(file: File, onProgress?: (pct: number) => void): Promise<{ bytes: Uint8Array; pages: number; notes: string[]; losses: Loss[] }> {
  const losses: Loss[] = [];
  let zip: JSZip;
  try { zip = await openZip(file); if (!zip.file('word/document.xml')) throw new Error(); } catch (e) { throw new Error(e instanceof TooLarge ? 'This Word file is too large to open safely here.' : 'This Word file can’t be opened. It may be damaged or locked with a password.'); }
  const body = await zip.file('word/document.xml')!.async('string');
  if (/<dgm:|<w:txbxContent|<wps:txbx/.test(body)) losses.push({ what: 'This document has a diagram or text box, which may look different here. Check the PDF before you send it.' });
  if (/<w:footnoteReference /.test(body)) losses.push({ what: 'Footnotes are placed at the end of their section instead of at the foot of each page.', mild: true });
  const [title] = [/<dc:title>([^<]*)<\/dc:title>/.exec(await zip.file('docProps/core.xml')?.async('string') ?? '')?.[1]?.trim()];
  await markPageNumbers(zip);
  // Some programs write a bare tab character where Word writes a tab.
  if (body.includes('\t')) zip.file('word/document.xml', body.replace(/<w:t(?: [^>]*)?>[^<]*\t[^<]*<\/w:t>/g, (t) => t.replace(/\t/g, '</w:t><w:tab/><w:t xml:space="preserve">')));
  // Word's usual distance between tab stops, for files that don't say.
  const settings = await zip.file('word/settings.xml')?.async('string');
  if (settings && !settings.includes('w:defaultTabStop')) zip.file('word/settings.xml', settings.replace('</w:settings>', '<w:defaultTabStop w:val="720"/></w:settings>'));
  onProgress?.(10);

  const { shadow, stage, close } = openStage('font-family:"Times New Roman";font-size:10pt;color:#000;text-align:left;');
  const styles = document.createElement('div');
  const extra = document.createElement('style');
  extra.textContent = ':where(.docx td){padding-left:5.4pt;padding-right:5.4pt} .docx footer{min-height:0!important} .docx ol{list-style:none;margin:12pt 0 0;padding:4pt 0 0;border-top:.5pt solid #888} .docx sup,.docx sub{font-size:65%;line-height:0} .docx,.docx *{hyphens:manual!important} p.is-numbered::before{content:none!important} section.docx{overflow:visible!important;flex:none}';
  shadow.append(styles, extra, stage);
  const shelf = new FontShelf();
  try {
    await disarm(zip);
    const { found, lost } = await markDrawings(zip);
    if (lost) losses.push({ what: `${lost === 1 ? 'One chart is' : `${lost} charts are`} of a kind we can’t draw, so ${lost === 1 ? 'it was' : 'they were'} left out.`, gone: { charts: lost } });
    const packed = await zip.generateAsync({ type: 'blob' });
    const layOut = async () => {
      await renderAsync(packed, stage, styles, { ignoreFonts: true, experimental: true, renderAltChunks: false, ignoreLastRenderedPageBreak: true, breakPages: true }).catch(() => { throw new Error('This Word file can’t be read. It may be damaged.'); });
      const page = stage.querySelector('.docx-wrapper');
      if (!page) throw new Error('This Word file is empty.');
      writeListNumbers(page);
      placeDrawings(page, found);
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
    if (painter.missing) losses.push({ gone: { pictures: painter.missing }, what: `${painter.missing === 1 ? 'One picture is' : `${painter.missing} pictures are`} in an old Windows format (WMF or EMF) this browser can’t draw, so ${painter.missing === 1 ? 'it was' : 'they were'} left out.` });
    return { bytes: await doc.save(), pages: plans.length, notes: losses.map((l) => l.what), losses };
  } finally {
    close();
    shelf.clear();
  }
}
