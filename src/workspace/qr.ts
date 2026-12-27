/** QR codes, made on the person's own device. */
import QRCode from 'qrcode';

export type QrKind = 'link' | 'text' | 'wifi' | 'email' | 'phone' | 'contact';
export type QrFields = Record<'link' | 'text' | 'ssid' | 'password' | 'security' | 'hidden' | 'to' | 'subject' | 'body' | 'phone' | 'first' | 'last' | 'company' | 'role' | 'cphone' | 'cemail' | 'site', string>;
export const EMPTY: QrFields = { link: '', text: '', ssid: '', password: '', security: 'WPA', hidden: '', to: '', subject: '', body: '', phone: '', first: '', last: '', company: '', role: '', cphone: '', cemail: '', site: '' };

const escWifi = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');
const escCard = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([;,])/g, '\\$1');
export const fullLink = (s: string) => { const t = s.trim(); return !t || /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`; };

/** The words to put in the code, or what is still missing. */
export function payload(kind: QrKind, f: QrFields): { data: string } | { missing: string } {
  const t = (k: keyof QrFields) => f[k].trim();
  if (kind === 'link') {
    if (!t('link')) return { missing: 'Type or paste a link.' };
    try { const u = new URL(fullLink(f.link)); return /^https?:$/.test(u.protocol) && !u.hostname.includes('.') && u.hostname !== 'localhost' ? { missing: 'That does not look like a full web address yet.' } : { data: fullLink(f.link) }; } catch { return { missing: 'That does not look like a web address.' }; }
  }
  if (kind === 'text') return t('text') ? { data: f.text } : { missing: 'Type some words.' };
  if (kind === 'wifi') {
    if (!f.ssid) return { missing: 'Type the name of the Wi-Fi network.' };
    if (f.security !== 'nopass' && f.password.length < (f.security === 'WEP' ? 5 : 8)) return { missing: `The password has at least ${f.security === 'WEP' ? 5 : 8} characters.` };
    return { data: `WIFI:T:${f.security};S:${escWifi(f.ssid)};${f.security === 'nopass' ? '' : `P:${escWifi(f.password)};`}${f.hidden ? 'H:true;' : ''};` };
  }
  if (kind === 'email') {
    if (!/^\S+@\S+\.\S+$/.test(t('to'))) return { missing: 'Type the email address to write to.' };
    const extra = [['subject', t('subject')], ['body', t('body')]].filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    return { data: `mailto:${t('to')}${extra ? `?${extra}` : ''}` };
  }
  if (kind === 'phone') { const n = t('phone').replace(/[^\d+*#]/g, ''); return n.length > 2 ? { data: `tel:${n}` } : { missing: 'Type a phone number.' }; }
  if (!t('first') && !t('last') && !t('company')) return { missing: 'Type a name or a company.' };
  const name = [t('first'), t('last')].filter(Boolean).join(' ') || t('company');
  return { data: ['BEGIN:VCARD', 'VERSION:3.0', `N:${escCard(t('last'))};${escCard(t('first'))};;;`, `FN:${escCard(name)}`,
    t('company') && `ORG:${escCard(t('company'))}`, t('role') && `TITLE:${escCard(t('role'))}`, t('cphone') && `TEL;TYPE=CELL:${t('cphone')}`,
    t('cemail') && `EMAIL:${t('cemail')}`, t('site') && `URL:${fullLink(f.site)}`, 'END:VCARD'].filter(Boolean).join('\r\n') };
}

const light = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** Phones need dark squares on a light background, clearly apart. */
export function scanWarning(dark: string, paper: string): string {
  const a = light(dark); const b = light(paper);
  if (a >= b) return 'The squares should be darker than the background, or many phones will not read this code.';
  return (b + 0.05) / (a + 0.05) < 4 ? 'These two colours are close together, so some phones may not read this code.' : '';
}

export type QrLook = { dark: string; paper: string; size: number; level: 'M' | 'H' };
const options = ({ dark, paper, level }: QrLook) => ({ errorCorrectionLevel: level, margin: 4, color: { dark, light: paper } });
const tooLong = (e: unknown) => new Error(/too big|amount of data/i.test(String(e)) ? 'That is too much for one QR code. Use fewer words, or a link to a page.' : 'The code could not be made.');

export async function qrCanvas(data: string, look: QrLook): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  try { await QRCode.toCanvas(canvas, data, { ...options(look), width: look.size }); } catch (e) { throw tooLong(e); }
  return canvas;
}
export async function qrSvg(data: string, look: QrLook): Promise<string> {
  try { return await QRCode.toString(data, { ...options(look), type: 'svg' }); } catch (e) { throw tooLong(e); }
}
