/** Stands in for a large library of old alphabets that the Outlook reader asks for. Browsers already know them. */
const NAMES: Record<string, string> = { ucs2: 'utf-16le', utf16le: 'utf-16le', latin1: 'windows-1252', binary: 'windows-1252', ascii: 'windows-1252', utf7: 'utf-8' };
export function decoderFor(encoding: string | number): TextDecoder {
  const name = String(encoding).toLowerCase().replace(/^cp/, '');
  const code = /^\d+$/.test(name) ? Number(name) : 0;
  const label = code === 65001 ? 'utf-8' : code === 932 ? 'shift_jis' : code === 936 ? 'gbk' : code === 949 ? 'euc-kr' : code === 950 ? 'big5' : code === 20127 ? 'windows-1252' : code >= 28591 && code <= 28606 ? `iso-8859-${code - 28590}` : code === 20866 ? 'koi8-r' : code === 1200 ? 'utf-16le' : code ? `windows-${code}` : NAMES[name.replace(/[-_]/g, '')] ?? name;
  try { return new TextDecoder(label); } catch { return new TextDecoder('windows-1252'); }
}
export const decode = (data: Uint8Array, encoding: string) => decoderFor(encoding).decode(data);
export const encode = (text: string) => new TextEncoder().encode(text);
