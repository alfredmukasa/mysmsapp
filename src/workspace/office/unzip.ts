/** Opens Word and Excel files, which are ZIP files with XML inside, and refuses ones made to fill up the memory. */
import JSZip from 'jszip';

const MOST = 400 * 1024 * 1024;
export class TooLarge extends Error {}
/** The only way a packed file is opened here: one that says it unpacks to more than a browser can hold is refused first. */
export async function openZip(file: Blob | ArrayBuffer, options?: JSZip.JSZipLoadOptions): Promise<JSZip> {
  const zip = await JSZip.loadAsync(file instanceof Blob ? await file.arrayBuffer() : file, options);
  const size = Object.values(zip.files).reduce((n, f) => n + ((f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0), 0);
  if (size > MOST) throw new TooLarge('This file is too large to open safely here.');
  return zip;
}

export async function openOffice(file: Blob, kind: 'Word' | 'Excel', needs: string): Promise<JSZip> {
  const data = await file.arrayBuffer();
  const head = new Uint8Array(data, 0, Math.min(4, data.byteLength));
  // A file with a password, and the format used before 2007, are not ZIP files.
  if (head[0] === 0xd0 && head[1] === 0xcf) throw new Error(`This ${kind} file is locked with a password, or was saved by a very old version. Open it in ${kind}, save it again as ${kind === 'Word' ? '.docx' : '.xlsx'} without a password, and add that file.`);
  let zip: JSZip;
  try { zip = await openZip(data); } catch (e) { throw new Error(e instanceof TooLarge ? `This ${kind} file is too large to open safely here.` : `This ${kind} file can’t be opened. It may be damaged.`); }
  if (!zip.file(needs)) throw new Error(`This is not ${kind === 'Excel' ? 'an Excel' : 'a Word'} file we can read. It may be damaged.`);
  return zip;
}

/** A part of the file as XML, or nothing when it is missing or broken. */
export async function partOf(zip: JSZip, name: string): Promise<Document | null> {
  const text = await zip.file(name)?.async('string');
  if (!text) return null;
  const xml = new DOMParser().parseFromString(text.replace(/^\uFEFF/, ''), 'application/xml');
  return xml.getElementsByTagName('parsererror').length ? null : xml;
}
/** Children and descendants by name, whatever prefix the program that made the file used. */
export const all = (from: Document | Element | null | undefined, name: string) => (from ? [...from.getElementsByTagNameNS('*', name)] : []);
export const one = (from: Document | Element | null | undefined, name: string): Element | undefined => from?.getElementsByTagNameNS('*', name)[0];
export const kids = (from: Element | null | undefined, name: string) => (from ? [...from.children].filter((e) => e.localName === name) : []);

/** Where the links of a part lead: rId → address. */
export async function linksOf(zip: JSZip, part: string): Promise<Map<string, { type: string; target: string; outside: boolean }>> {
  const [, dir, name] = /^(.*\/)?([^/]+)$/.exec(part)!;
  const rels = await partOf(zip, `${dir ?? ''}_rels/${name}.rels`);
  return new Map(all(rels, 'Relationship').map((r) => {
    const outside = r.getAttribute('TargetMode') === 'External'; const target = r.getAttribute('Target') ?? '';
    const path = outside ? target : target.startsWith('/') ? target.slice(1) : new URL(target, `http://x/${dir ?? ''}`).pathname.slice(1);
    return [r.getAttribute('Id') ?? '', { type: (r.getAttribute('Type') ?? '').split('/').pop()!, target: outside ? path : decodeURI(path), outside }];
  }));
}
