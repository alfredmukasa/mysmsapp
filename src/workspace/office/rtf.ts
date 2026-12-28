/** Outlook often keeps a web page wrapped inside RTF. This unwraps it again. */
import { decoderFor } from './iconv';

const CHARSETS: Record<number, number> = { 0: 1252, 128: 932, 129: 949, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258, 177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250 };
const SIGNS: Record<string, string> = { lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•', endash: '–', emdash: '—', par: '\r\n', line: '\r\n', tab: '\t' };

/** The web page inside, or nothing when the message was written as RTF. */
export function htmlFromRtf(rtf: Uint8Array): string | null {
  const s = decoderFor('latin1').decode(rtf);
  if (!/\\fromhtml1/.test(s.slice(0, 2000))) return null;
  type Group = { skip: boolean; hide: boolean; tag: boolean; fonts: boolean; uc: number; page: number };
  let page = 1252; const pages = new Map<number, number>(); let font = 0;
  let g: Group = { skip: false, hide: false, tag: false, fonts: false, uc: 1, page };
  const stack: Group[] = []; const out: string[] = []; let bytes: number[] = []; let bytesPage = page; let ignore = 0;
  const flush = () => { if (bytes.length) { out.push(decoderFor(bytesPage).decode(new Uint8Array(bytes))); bytes = []; } };
  const byte = (v: number) => { if (ignore) { ignore -= 1; return; } if (g.skip || (g.hide && !g.tag)) return; if (bytesPage !== g.page) flush(); bytesPage = g.page; bytes.push(v); };
  const say = (t: string) => { if (g.skip || (g.hide && !g.tag)) return; flush(); out.push(t); };
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === '{') { stack.push(g); g = { ...g }; i += 1; continue; }
    if (c === '}') { const { hide } = g; g = stack.pop() ?? g; if (g.tag) g.hide = hide; i += 1; continue; }
    if (c === '\r' || c === '\n') { i += 1; continue; }
    if (c !== '\\') { byte(s.charCodeAt(i)); i += 1; continue; }
    const m = /^([a-z]+)(-?\d+)? ?/i.exec(s.slice(i + 1, i + 60));
    if (!m) {
      const n = s[i + 1];
      if (n === "'") { byte(parseInt(s.slice(i + 2, i + 4), 16) || 0); i += 4; continue; }
      if (n === '*') { const next = /^\s*\\([a-z]+)/i.exec(s.slice(i + 2, i + 60)); if (next?.[1] === 'htmltag') g.tag = true; else g.skip = true; }
      else if (n === '~') say('&nbsp;'); else if (n === '_') say('&#8209;'); else if (n === '-') say('&shy;');
      else if (n === '\\' || n === '{' || n === '}') byte(n.charCodeAt(0));
      i += 2; continue;
    }
    i += 1 + m[0].length;
    const [, word, value] = m; const n = value === undefined ? undefined : Number(value);
    if (word === 'htmlrtf') g.hide = n !== 0;
    else if (word === 'ansicpg' && n) { page = n; g.page = n; }
    else if (word === 'fonttbl') { g.fonts = true; g.skip = true; }
    else if (/^(colortbl|stylesheet|info|pict|object|header|footer|listtable|listoverridetable)$/.test(word)) g.skip = true;
    else if (word === 'f' && n !== undefined) { font = n; if (!g.fonts) g.page = pages.get(n) ?? page; }
    else if (word === 'fcharset' && g.fonts && n !== undefined) pages.set(font, CHARSETS[n] ?? page);
    else if (word === 'uc' && n !== undefined) g.uc = n;
    else if (word === 'u' && n !== undefined) { say(String.fromCharCode(n < 0 ? n + 65536 : n)); ignore = g.uc; }
    else if (word === 'bin' && n) i += n;
    else if (SIGNS[word]) say(SIGNS[word]);
  }
  flush();
  const html = out.join('');
  return /<\w/.test(html) ? html : null;
}
