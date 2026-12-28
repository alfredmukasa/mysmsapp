/** Reads a saved email: .eml from most mail programs, .msg from Outlook. Nothing in it is opened or run. */

export type MailFile = { name: string; type: string; data: Uint8Array; /** What the message calls it when it shows it as a picture. */ id?: string };
export type Mail = { subject: string; from: string; to: string; cc: string; bcc: string; sent: string; html?: string; text?: string; files: MailFile[]; notes: string[] };

/** Names in an email are written by a stranger: no folders, no hidden signs that make “exe.pdf” out of “fdp.exe”. */
const safeName = (name: string, fallback: string) => name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').replace(/[/\\:*?"<>|]/g, '_').replace(/^\.+/, '').trim().slice(-120) || fallback;
const EXTENSIONS: Record<string, string> = { 'message/rfc822': 'eml', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'application/pdf': 'pdf', 'text/plain': 'txt', 'text/calendar': 'ics' };
const TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', pdf: 'application/pdf' };

/** The time as the sender's own clock showed it, with how far that is from UTC. */
export function stampOf(raw: string): string {
  const at = Date.parse(raw.replace(/\([^)]*\)/g, '').trim());
  if (Number.isNaN(at)) return raw.trim();
  const zone = /([+-])(\d{2}):?(\d{2})\s*(?:\(|$)/.exec(raw.trim());
  const away = zone ? (zone[1] === '-' ? -1 : 1) * (Number(zone[2]) * 60 + Number(zone[3])) : 0;
  const d = new Date(at + away * 60_000);
  const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d).replace(/^(\w+) /, '$1, ');
  return `${date}, ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} (UTC${away ? `${zone![1] === '-' ? '−' : '+'}${zone![2]}:${zone![3]}` : ''})`;
}

const person = (name?: string, address?: string) => {
  const mail = address && address.includes('@') ? address : '';
  // The address is always shown, because the name can say anything.
  return name && mail && name.toLowerCase() !== mail.toLowerCase() ? `${name} <${mail}>` : mail || name || '';
};

async function readEml(data: ArrayBuffer): Promise<Mail> {
  const { default: PostalMime } = await import('postal-mime');
  const mail = await PostalMime.parse(data, { attachmentEncoding: 'arraybuffer', rfc822Attachments: true, forceRfc822Attachments: true, maxPartCount: 2000 }).catch(() => null);
  const header = (key: string) => mail?.headers.find((h) => h.key === key)?.value ?? '';
  if (!mail || !(header('from') || header('subject') || header('date') || header('received')) || (!mail.html && !mail.text && !mail.attachments.length && !header('date'))) throw new Error('This is not an email we can read. Save the message again from your mail program as .eml or .msg.');
  type Who = { name?: string; address?: string; group?: Who[] };
  const people = (list?: Who | Who[]): string => (Array.isArray(list) ? list : list ? [list] : []).map((p) => (p.group ? `${p.name}: ${people(p.group)}` : person(p.name, p.address))).filter(Boolean).join('; ');
  const files = mail.attachments.map((a, i): MailFile => {
    const type = a.mimeType || 'application/octet-stream';
    return { name: safeName(a.filename ?? '', `attachment-${i + 1}.${EXTENSIONS[type] ?? 'bin'}`), type, data: a.content instanceof Uint8Array ? a.content : typeof a.content === 'string' ? new TextEncoder().encode(a.content) : new Uint8Array(a.content), id: a.contentId?.replace(/^<|>$/g, '') };
  });
  return { subject: mail.subject ?? '', from: people(mail.from), to: people(mail.to), cc: people(mail.cc), bcc: people(mail.bcc), sent: header('date') ? stampOf(header('date')) : '', html: mail.html, text: mail.text, files, notes: [] };
}

async function readMsg(data: ArrayBuffer): Promise<Mail> {
  const [{ default: Reader }, { decompressRTF }, { htmlFromRtf }, { decoderFor }] = await Promise.all([import('@kenjiuno/msgreader'), import('@kenjiuno/decompressrtf'), import('./rtf'), import('./iconv')]);
  const MsgReader = (Reader as unknown as { default?: typeof Reader }).default ?? Reader;
  let reader = new MsgReader(data);
  let mail = reader.getFileData();
  if (mail.error) throw new Error('This Outlook file can’t be read. It may be damaged.');
  // Something else in Outlook's kind of file, or one that is damaged, has none of these.
  if (!mail.subject && !mail.senderName && !mail.body && !mail.html?.length && !mail.compressedRtf?.length && !mail.recipients?.length && !mail.attachments?.length) throw new Error('This Outlook file can’t be read. It may be damaged.');
  // Old Outlook files don't say how accents are saved until they have been read once.
  if (mail.messageCodepage && mail.messageCodepage !== 1252 && mail.messageCodepage !== 1200) { reader = new MsgReader(data); reader.parserConfig = { ansiEncoding: String(mail.messageCodepage) }; mail = reader.getFileData(); }
  if (mail.messageClass && /^IPM\.(Appointment|Contact|Task|StickyNote|DistList)/i.test(mail.messageClass)) throw new Error('This Outlook file is a calendar entry, contact or task, not an email.');
  let html = mail.html?.length ? decoderFor(mail.internetCodepage ?? 65001).decode(mail.html) : mail.bodyHtml;
  if (!html && mail.compressedRtf?.length) try { html = htmlFromRtf(new Uint8Array(decompressRTF([...mail.compressedRtf]))) ?? undefined; } catch { /* use the plain words */ }
  const headers = (mail.headers ?? '').replace(/\r?\n[ \t]+/g, ' ');
  const date = /^date:\s*(.+)$/im.exec(headers)?.[1] ?? mail.clientSubmitTime ?? mail.messageDeliveryTime ?? '';
  const people = (type: string) => (mail.recipients ?? []).filter((r) => (r.recipType ?? 'to') === type).map((r) => person(r.name, [r.smtpAddress, r.email, r.name].find((a) => a?.includes('@')))).filter(Boolean).join('; ');
  const sender = [mail.senderSmtpAddress, mail.creatorSMTPAddress, mail.sentRepresentingSmtpAddress, mail.senderEmail, /^from:.*?([^\s<>"]+@[^\s<>"]+)/im.exec(headers)?.[1]].find((a) => a?.includes('@'));
  const files: MailFile[] = []; const notes: string[] = [];
  for (const [i, a] of (mail.attachments ?? []).entries()) {
    try {
      const got = reader.getAttachment(a);
      const name = safeName(a.innerMsgContent ? `${a.name ?? 'message'}.msg` : a.fileName ?? got.fileName ?? '', `attachment-${i + 1}.bin`);
      files.push({ name, type: a.attachMimeTag ?? TYPES[name.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream', data: new Uint8Array(got.content), id: a.pidContentId?.replace(/^<|>$/g, '') });
    } catch { notes.push(`An attachment${a.fileName ? `, ${safeName(a.fileName, '')},` : ''} can’t be read and was left out.`); }
  }
  return { subject: mail.subject ?? '', from: person(mail.senderName, sender), to: people('to'), cc: people('cc'), bcc: people('bcc'), sent: date ? stampOf(date) : '', html, text: mail.body, files, notes };
}

export async function readMail(file: Blob): Promise<Mail> {
  const data = await file.arrayBuffer();
  const head = new Uint8Array(data, 0, Math.min(8, data.byteLength));
  if (!head.length) throw new Error('This file is empty.');
  // The content decides, not the name: .msg files are often renamed.
  const mail = head[0] === 0xd0 && head[1] === 0xcf ? await readMsg(data) : await readEml(data);
  if (!mail.html && !mail.text?.trim() && mail.files.some((f) => /\.p7m$/i.test(f.name) || /pkcs7-mime/i.test(f.type))) throw new Error('This email is encrypted, so only your mail program can open it.');
  return mail;
}
