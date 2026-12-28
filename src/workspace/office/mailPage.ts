/**
 * Makes a page of an email. The email was written by a stranger, so only plain layout is kept: nothing in it
 * can run, and nothing is fetched from the web. Loading its pictures would tell the sender it was opened.
 */
import DOMPurify from 'dompurify';
import type { Mail, MailFile } from './readMail';

const TAGS = 'a abbr address article aside b bdi bdo big blockquote br caption center cite code col colgroup dd del dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark nav ol p pre q s samp section small span strike strong sub sup table tbody td tfoot th thead time tr tt u ul var wbr'.split(' ');
const ATTRS = 'align alt bgcolor border cellpadding cellspacing class color colspan dir face height href id lang nowrap rowspan size src start style type valign value width'.split(' ');
/** Styles that only change how words look and sit. Nothing that can lay one part over another. */
const STYLES = /^(color|background-color|font-(family|size|style|weight|variant.*|stretch)|text-(align|decoration.*|indent|transform|wrap.*)|line-height|letter-spacing|word-(spacing|break|wrap)|overflow-wrap|white-space.*|vertical-align|(margin|padding)-(top|right|bottom|left)|border-(top|right|bottom|left)-(color|style|width)|border-(collapse|spacing)|width|height|(min|max)-(width|height)|display|visibility|opacity|overflow(-[xy])?|float|clear|direction|unicode-bidi|list-style-(type|position)|table-layout|caption-side|empty-cells|box-sizing|flex.*|justify-content|align-(items|self|content)|row-gap|column-gap)$/;
const SAFE_CALLS = /^(rgba?|hsla?|calc|min|max|clamp)$/i;
const ROOT = 'mail-body';

const calm = (value: string) => !/[\\@{}<>]/.test(value) && [...value.matchAll(/([\w-]*)\(/g)].every((m) => SAFE_CALLS.test(m[1]));
/** The style in the browser's own words, with everything that is not on the list left out. */
function stylesIn(style: CSSStyleDeclaration): string[] {
  const kept: string[] = [];
  for (const name of style) {
    const value = style.getPropertyValue(name);
    if (value && STYLES.test(name) && calm(value)) kept.push(`${name}:${value}${style.getPropertyPriority(name) ? ' !important' : ''}`);
  }
  return kept;
}

/** Rules for phones and dark screens are not for paper. */
function forPaper(media: string, width: number): boolean {
  return media.split(',').some((q) => {
    const rest = q.toLowerCase().replace(/\(\s*(min|max)-(?:device-)?width\s*:\s*([\d.]+)px\s*\)/g, (_, side, px) => ((side === 'min' ? width >= Number(px) : width <= Number(px)) ? '' : 'no'));
    return /^\s*(only\s+)?(screen|all|print)?(\s*and\s*)*\s*$/.test(rest);
  });
}

function sheetOf(texts: string[], width: number): CSSStyleSheet {
  const lines: string[] = [];
  const take = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) { if (forPaper(rule.media.mediaText, width)) take(rule.cssRules); continue; }
      if (!(rule instanceof CSSStyleRule) || /:host|::|:has/i.test(rule.selectorText)) continue;
      const css = stylesIn(rule.style);
      if (css.length) lines.push(`${rule.selectorText.replace(/\bhtml\s+body\b/gi, 'body').replace(/(^|[\s,>+~(])(?:html|body)(?=$|[\s,.#:[>+~)])/gi, `$1.${ROOT}`)}{${css.join(';')}}`);
    }
  };
  // A sheet made this way never loads @import, and nothing in it is used until it has been cleaned.
  for (const text of texts) try { const raw = new CSSStyleSheet(); raw.replaceSync(text.replace(/<!--|-->/g, '')); take(raw.cssRules); } catch { /* unreadable styles are left out */ }
  const clean = new CSSStyleSheet();
  // Only the letter itself is styled, not the lines above it.
  clean.replaceSync('CSSScopeRule' in window ? `@scope (.${ROOT}){${lines.join('\n')}}` : lines.join('\n'));
  return clean;
}

const isPicture = (d: Uint8Array): string => {
  const at = (i: number, ...b: number[]) => b.every((v, n) => d[i + n] === v);
  return at(0, 0x89, 0x50, 0x4e, 0x47) ? 'image/png' : at(0, 0xff, 0xd8, 0xff) ? 'image/jpeg' : at(0, 0x47, 0x49, 0x46, 0x38) ? 'image/gif' : at(8, 0x57, 0x45, 0x42, 0x50) ? 'image/webp' : at(0, 0x42, 0x4d) ? 'image/bmp' : '';
};

export const sizeOf = (n: number) => (n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export type Page = { /** The letter with the lines above it. */ el: HTMLElement; body: HTMLElement; head: HTMLElement; sheet: CSSStyleSheet; /** Real attachments, without the pictures shown in the text. */ files: MailFile[]; notes: string[] };

/** Words with their web addresses turned into links. */
function linked(text: string): DocumentFragment {
  const out = document.createDocumentFragment(); let from = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]']/g)) {
    out.append(text.slice(from, m.index));
    const a = out.appendChild(document.createElement('a')); a.href = m[0]; a.textContent = m[0]; from = m.index + m[0].length;
  }
  out.append(text.slice(from));
  return out;
}

export function mailPage(mail: Mail, width: number): Page {
  const notes = [...mail.notes];
  const body = document.createElement('div');
  body.className = ROOT;
  body.style.cssText = 'font-family:Arial;font-size:14px;line-height:1.35;color:#000;overflow-wrap:break-word';
  const used = new Set<MailFile>(); let left = 0; let styles: string[] = [];
  if (mail.html?.trim()) {
    // A parsed document is not a page: it runs no scripts and loads no pictures.
    const raw = new DOMParser().parseFromString(mail.html, 'text/html');
    styles = [...raw.querySelectorAll('style')].filter((s) => s.namespaceURI === 'http://www.w3.org/1999/xhtml').map((s) => s.textContent ?? '');
    const own = raw.body.getAttribute('style'); const colours = { bg: raw.body.getAttribute('bgcolor'), text: raw.body.getAttribute('text') };
    const clean = DOMPurify.sanitize(raw.body.innerHTML, { ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTRS, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, KEEP_CONTENT: true, FORBID_CONTENTS: ['script', 'style', 'template', 'noscript', 'svg', 'math', 'title', 'iframe', 'object', 'video', 'audio', 'select', 'textarea'], RETURN_DOM: true }) as HTMLElement;
    for (const el of clean.querySelectorAll<HTMLElement>('[style]')) { const css = stylesIn(el.style).join(';'); if (css) el.setAttribute('style', css); else el.removeAttribute('style'); }
    for (const a of clean.querySelectorAll('a')) if (!/^(https?|mailto):/i.test(a.getAttribute('href') ?? '')) a.removeAttribute('href');
    for (const img of clean.querySelectorAll('img')) {
      const src = (img.getAttribute('src') ?? '').trim();
      img.removeAttribute('src');
      let data: Blob | null = null;
      if (/^cid:/i.test(src)) {
        let id = src.slice(4); try { id = decodeURIComponent(id); } catch { /* as it is */ }
        const file = mail.files.find((f) => f.id?.toLowerCase() === id.toLowerCase()) ?? mail.files.find((f) => f.name.toLowerCase() === id.split('@')[0].toLowerCase());
        const type = file && isPicture(file.data);
        if (file && type) { data = new Blob([file.data as BlobPart], { type }); used.add(file); }
      } else if (/^data:image\/(png|jpe?g|gif|webp|bmp);base64,/i.test(src)) {
        try { const b = Uint8Array.from(atob(src.slice(src.indexOf(',') + 1).replace(/\s/g, '')), (c) => c.charCodeAt(0)); const type = isPicture(b); if (type) data = new Blob([b], { type }); } catch { /* not a picture */ }
      }
      if (data) { img.src = URL.createObjectURL(data); continue; }
      // Pictures a pixel wide are only there to see who opens the email.
      const tiny = [img.getAttribute('width'), img.getAttribute('height')].some((v) => v !== null && parseFloat(v) <= 3);
      if (/^(https?:)?\/\//i.test(src) && !tiny) left += 1;
      const alt = img.getAttribute('alt')?.trim();
      if (alt && !tiny) { const span = clean.ownerDocument.createElement('span'); span.textContent = alt; span.setAttribute('style', 'color:#666'); img.replaceWith(span); } else img.remove();
    }
    const probe = document.implementation.createHTMLDocument('').createElement('div'); probe.setAttribute('style', own ?? '');
    body.style.cssText += `;${[colours.text && `color:${calm(colours.text) ? colours.text : ''}`, ...stylesIn(probe.style).filter((s) => !/^(margin|padding|width|height|min-|max-|display|visibility|opacity|overflow)/.test(s))].filter(Boolean).join(';')}`;
    if (colours.bg && calm(colours.bg) && !/^#?fff(fff)?$|^white$/i.test(colours.bg)) body.style.backgroundColor = colours.bg;
    body.append(...clean.childNodes);
  } else {
    body.style.cssText += ';white-space:pre-wrap;font-family:Calibri;font-size:15px';
    body.append(linked((mail.text ?? '').replace(/\r\n?/g, '\n').trim()));
  }
  if (left) notes.push(`${left === 1 ? 'One picture is' : `${left} pictures are`} kept on the web and ${left === 1 ? 'was' : 'were'} not loaded, because that would tell the sender you opened the email.`);

  const files = mail.files.filter((f) => !used.has(f));
  const head = document.createElement('div');
  head.style.cssText = 'font-family:Calibri;font-size:14px;line-height:1.35;color:#000;border-bottom:1px solid #999;margin:0 0 16px;padding:0 0 12px';
  const title = head.appendChild(document.createElement('p'));
  title.style.cssText = 'margin:0 0 10px;font-size:22px;font-weight:700;line-height:1.2;overflow-wrap:anywhere';
  title.textContent = mail.subject || '(no subject)';
  const table = head.appendChild(document.createElement('table'));
  table.style.cssText = 'border-collapse:collapse;width:100%';
  for (const [label, value] of linesOf(mail, files)) {
    const tr = table.insertRow();
    const [a, b] = [tr.insertCell(), tr.insertCell()];
    a.style.cssText = 'width:96px;padding:1px 0;color:#666;vertical-align:top'; b.style.cssText = 'padding:1px 0;vertical-align:top;overflow-wrap:anywhere';
    a.textContent = label; b.textContent = value;
  }
  const el = document.createElement('div');
  el.style.width = `${width}px`;
  el.append(head, body);
  return { el, body, head, sheet: sheetOf(styles, width), files, notes };
}

export const linesOf = (mail: Mail, files: MailFile[]): Array<[string, string]> => ([['From', mail.from], ['To', mail.to], ['Cc', mail.cc], ['Bcc', mail.bcc], ['Date', mail.sent], ['Attachments', files.map((f) => `${f.name} (${sizeOf(f.data.length)})`).join(', ')]] as Array<[string, string]>).filter(([, v]) => v);

const ROMAN: Array<[number, string]> = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
const roman = (n: number) => { let s = ''; for (const [v, r] of ROMAN) while (n >= v) { s += r; n -= v; } return s; };
const lettered = (n: number) => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(97 + ((n - 1) % 26)) + s; return s; };

/** The number of each item in a list, with the numbers the writer chose. */
export function numbersOf(list: Element): Map<Element, number> {
  const given = (el: Element, name: string) => (/^\s*-?\d+/.test(el.getAttribute(name) ?? '') ? parseInt(el.getAttribute(name)!, 10) : null);
  let n = given(list, 'start') ?? 1; const out = new Map<Element, number>();
  for (const li of list.children) if (li.localName === 'li') { n = given(li, 'value') ?? n; out.set(li, n); n += 1; }
  return out;
}

/** The browser draws the dots and numbers of a list itself, where nothing can read them. This writes them down as words. */
export function writeMarks(body: HTMLElement, plain = false) {
  const numbers = new Map([...body.querySelectorAll('ol, ul')].flatMap((l) => [...numbersOf(l)]));
  const marks = [...body.querySelectorAll('li')].map((li) => {
    const { display, listStyleType: type, listStylePosition } = getComputedStyle(li); const n = numbers.get(li) ?? 1;
    if (display !== 'list-item' || type === 'none') return null;
    const mark = /^["']/.test(type) ? type.slice(1, -1).trim() : type === 'disc' ? '•' : type === 'circle' ? '◦' : type === 'square' ? '▪'
      : `${n < 1 ? n : /^lower-(alpha|latin)$/.test(type) ? lettered(n) : /^upper-(alpha|latin)$/.test(type) ? lettered(n).toUpperCase() : type === 'lower-roman' ? roman(n) : type === 'upper-roman' ? roman(n).toUpperCase() : n}.`;
    return { li, mark, inside: plain || listStylePosition === 'inside' };
  });
  for (const m of marks) {
    if (!m) continue;
    // It belongs on the first line of the words, which may sit in a paragraph of their own.
    let at: Element = m.li;
    for (;;) { const first: ChildNode | undefined = [...at.childNodes].find((c) => c.nodeType === 1 || c.nodeValue?.trim()); if (first instanceof HTMLElement && /^(p|div|h[1-6])$/.test(first.localName)) at = first; else break; }
    let deep = -1; for (let e: Element | null = m.li; e && e !== body; e = e.parentElement) if (/^[uo]l$/.test(e.localName)) deep += 1;
    const span = document.createElement('span'); span.textContent = `${plain ? '  '.repeat(Math.max(0, deep)) : ''}${m.mark} `;
    span.style.cssText = `white-space:pre;text-indent:0;${m.inside ? '' : 'display:inline-block;width:5em;margin-inline-start:-5em;text-align:end'}`;
    at.prepend(span);
  }
}

/** Once it is on the page: takes away what a mail program would not show either, and shrinks pictures that are too wide. */
export function tidy(page: Page, width: number) {
  for (const el of [...page.body.querySelectorAll<HTMLElement>('*')]) {
    if (!el.isConnected || el.localName === 'br') continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.opacity === '0' || parseFloat(cs.fontSize) < 2 || (/hidden|clip/.test(cs.overflowY) && el.clientHeight < 2 && el.scrollHeight > 2)) { el.remove(); continue; }
    if (cs.visibility === 'hidden' && !el.childElementCount) el.textContent = '';
    if (el instanceof HTMLImageElement && el.getBoundingClientRect().width > width) { el.style.setProperty('width', `${width}px`, 'important'); el.style.setProperty('height', 'auto', 'important'); el.style.setProperty('max-width', 'none', 'important'); }
  }
}
