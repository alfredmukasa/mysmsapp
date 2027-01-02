/**
 * Before the malware check: is this a kind of file that may be shared, is it really that kind, and can it be looked
 * into completely? Anything unusual is declined. Nothing from the file is ever run, or written anywhere.
 */
import { open } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { fileTypeFromBuffer, fileTypeFromFile } from 'file-type';
import yauzl from 'yauzl';

export const policy = JSON.parse(readFileSync(new URL('./policy.json', import.meta.url), 'utf8'));
const { types, zip: ZIP } = policy;
const HEAD = 64 * 1024;

/** @returns {{ verdict: 'unsupported' | 'skipped', reason: string }} */
const declined = (reason, verdict = 'unsupported') => ({ verdict, reason });
const extOf = (name) => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toLowerCase() ?? '';
const known = (ext) => Object.hasOwn(types, ext);

/** Text has no signature, so it is text when nothing else claims it, and when it holds nothing text never holds. */
function plainText(head) {
  const wide = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff); // UTF-16, as some spreadsheets write
  if (!wide && head.includes(0)) return false;
  const start = head.subarray(0, 1024).toString('utf8').replace(/^\uFEFF/, '').trimStart().toLowerCase();
  return !/^(#!|<!doctype html|<html|<head|<body|<script|<svg|<\?xml|<\?php|<%|@echo off)/.test(start);
}
/** Whether what the first bytes say fits the ending of the name. */
export function fits(ext, mime, head) {
  if (!known(ext)) return false;
  const { is } = types[ext];
  if (!is.length) return !mime && plainText(head);
  return Boolean(mime) && is.some((m) => (m.endsWith('/') ? mime.startsWith(m) : mime === m));
}

/** What a Mac or Windows adds to a ZIP by itself. Only when it really is that, so nothing can hide behind such a name. */
function addedBySystem(name, mime, head) {
  const last = name.split('/').at(-1);
  if (name.startsWith('__MACOSX/')) return head.readUInt32BE?.(0) === 0x00051607;
  if (last === '.DS_Store') return head.subarray(4, 8).toString('latin1') === 'Bud1';
  if (last === 'Thumbs.db') return mime === 'application/x-cfb';
  return last === 'desktop.ini' && !mime && plainText(head);
}
const SYSTEM = /^__MACOSX\/|(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/;

const openZip = (path) => new Promise((resolve, reject) => {
  // yauzl refuses names with .. or a drive letter, and compares the sizes in the list with what really comes out.
  yauzl.open(path, { lazyEntries: true, strictFileNames: false, validateEntrySize: true, autoClose: false }, (e, z) => (e ? reject(e) : resolve(z)));
});
const readHead = (z, entry) => new Promise((resolve, reject) => {
  z.openReadStream(entry, (e, stream) => {
    if (e) { reject(e); return; }
    const parts = []; let n = 0; let done = false;
    const finish = () => { if (!done) { done = true; stream.destroy(); resolve(Buffer.concat(parts).subarray(0, HEAD)); } };
    stream.on('data', (d) => { parts.push(d); n += d.length; if (n >= HEAD) finish(); });
    stream.on('end', finish);
    stream.on('error', (x) => { if (!done) { done = true; reject(x); } });
  });
});

/**
 * Look through the list of a ZIP. In one that somebody shares, every file inside has to be of an allowed kind too.
 * `within` is for office documents, which are ZIPs: the file or folder that has to be there.
 */
async function lookInZip(path, size, within, signal) {
  let z;
  try { z = await openZip(path); } catch { return declined('zip_broken'); }
  try {
    if (z.entryCount > ZIP.entries) return declined('zip_entries', 'skipped');
    let bytes = 0; let found = !within; let count = 0;
    const seen = new Set();
    return await new Promise((resolve) => {
      const no = (reason, verdict) => resolve(declined(reason, verdict));
      z.on('error', () => no('zip_broken'));
      z.on('end', () => resolve(found ? null : declined('wrong_type')));
      z.on('entry', (entry) => {
        (async () => {
          if (signal?.aborted) return no('timeout', 'skipped');
          const name = entry.fileName;
          if ((count += 1) > ZIP.entries) return no('zip_entries', 'skipped');
          if (name.length > ZIP.path || seen.has(name)) return no('zip_names');
          seen.add(name);
          if (entry.generalPurposeBitFlag & 1 || entry.isEncrypted?.()) return no('encrypted');
          bytes += entry.uncompressedSize;
          if (bytes > ZIP.bytes) return no('zip_too_large', 'skipped');
          if (bytes > ZIP.ratioFrom && bytes > size * ZIP.ratio) return no('zip_bomb', 'skipped');
          if (((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000) return no('zip_link');
          if (within) {
            if (name === within || (within.endsWith('/') && name.startsWith(within))) found = true;
            if (/(^|\/)vbaproject\.bin$/i.test(name) || /(^|\/)(basic|scripts)\//i.test(name)) return no('macros');
          } else if (!name.endsWith('/') && SYSTEM.test(name)) {
            const head = entry.uncompressedSize > 0 ? await readHead(z, entry) : null;
            if (head && (head.length < 8 || !addedBySystem(name, (await fileTypeFromBuffer(head))?.mime, head))) return no('zip_type');
          } else if (!name.endsWith('/')) {
            const ext = extOf(name);
            if (!known(ext)) return no('zip_type');
            if (types[ext].kind === 'archive') return no('zip_in_zip');
            if (entry.uncompressedSize > 0) {
              const head = await readHead(z, entry);
              if (!fits(ext, (await fileTypeFromBuffer(head))?.mime, head)) return no('zip_type');
            }
          }
          return z.readEntry();
        })().catch(() => no('zip_broken'));
      });
      z.readEntry();
    });
  } finally { z.close(); }
}

/** Null when the malware check may go ahead, or why this file cannot be shared. */
export async function inspect(path, ext, size, signal) {
  if (!known(ext)) return declined('type');
  const file = await open(path);
  let head;
  try { head = (await file.read(Buffer.alloc(Math.min(HEAD, size)), 0, Math.min(HEAD, size), 0)).buffer; } finally { await file.close(); }
  let mime;
  try { mime = (await fileTypeFromFile(path))?.mime; } catch { return declined('unreadable'); }
  if (!fits(ext, mime, head)) return declined('wrong_type');
  const { zip, kind } = types[ext];
  return zip || kind === 'archive' ? lookInZip(path, size, zip, signal) : null;
}
