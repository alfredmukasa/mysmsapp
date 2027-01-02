/** Small harmless files, made here so that none has to be stored. */
import { randomBytes } from 'node:crypto';
import { crc32, deflateRawSync } from 'node:zlib';

const u = (n, size) => { const b = Buffer.alloc(size); if (size === 2) b.writeUInt16LE(n); else b.writeUInt32LE(n >>> 0); return b; };
/** A ZIP with these files. `flag` 1 marks an entry as locked, `says` lies about its size, `link` makes it a symbolic link. */
export function zip(entries) {
  const locals = []; const list = []; let at = 0;
  for (const { name, data = '', flag = 0, says, link = false } of entries) {
    const raw = Buffer.from(data); const body = deflateRawSync(raw); const n = Buffer.from(name);
    const size = says ?? raw.length;
    const common = [u(flag | 0x800, 2), u(8, 2), u(0, 2), u(0x21, 2), u(crc32(raw), 4), u(body.length, 4), u(size, 4), u(n.length, 2), u(0, 2)];
    const local = Buffer.concat([u(0x04034b50, 4), u(20, 2), ...common, n, body]);
    list.push(Buffer.concat([u(0x02014b50, 4), u(0x0314, 2), u(20, 2), ...common, u(0, 2), u(0, 2), u(0, 2), u((link ? 0o120777 : 0o100644) * 65536, 4), u(at, 4), n]));
    locals.push(local); at += local.length;
  }
  const dir = Buffer.concat(list);
  return Buffer.concat([...locals, dir, u(0x06054b50, 4), u(0, 2), u(0, 2), u(list.length, 2), u(list.length, 2), u(dir.length, 4), u(at, 4), u(0, 2)]);
}
export const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
export const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
export const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(300)]);
export const docx = (more = []) => zip([{ name: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' }, { name: 'word/document.xml', data: '<w:document/>' }, ...more]);
/** The start of a film, and then as many bytes as asked. */
export const mp4Head = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.from([0, 0, 2, 0]), Buffer.from('isommp42')]);

/** A film of this many bytes, a megabyte at a time. No two stretches are alike, so nothing can be skipped as known. */
export function film(size, seed = randomBytes(1048576)) {
  return function* pieces() {
    for (let at = 0, n = 0; at < size; n += 1) {
      const piece = n ? Buffer.from(seed) : Buffer.concat([mp4Head, seed.subarray(0, 4096)]);
      piece.writeUInt32LE(n, piece.length - 4);
      yield piece.subarray(0, Math.min(piece.length, size - at)); at += piece.length;
    }
  };
}
/** A ZIP of exactly this size: a film that fills it, and behind that a small text. Nothing is packed tighter. */
export function filmThenText(size, text) {
  const last = Buffer.from(text);
  const head = (name, crc, bytes) => [u(0x800, 2), u(0, 2), u(0, 2), u(0x21, 2), u(crc, 4), u(bytes, 4), u(bytes, 4), u(name.length, 2), u(0, 2)];
  const names = ['film.mp4', 'text.txt'].map((n) => Buffer.from(n));
  const long = size - last.length - names.reduce((n, x) => n + 30 + 46 + 2 * x.length, 22);
  const pieces = film(long); let crc = 0;
  for (const p of pieces()) crc = crc32(p, crc);
  const entries = [[names[0], crc, long], [names[1], crc32(last), last.length]];
  const local = entries.map((e) => Buffer.concat([u(0x04034b50, 4), u(20, 2), ...head(...e), e[0]]));
  const second = local[0].length + long; const end = second + local[1].length + last.length;
  const dir = Buffer.concat(entries.map((e, i) => Buffer.concat([u(0x02014b50, 4), u(0x0314, 2), u(20, 2), ...head(...e), u(0, 2), u(0, 2), u(0, 2), u(0o100644 * 65536, 4), u(i ? second : 0, 4), e[0]])));
  return function* all() {
    yield local[0]; yield* pieces(); yield Buffer.concat([local[1], last, dir, u(0x06054b50, 4), u(0, 2), u(0, 2), u(2, 2), u(2, 2), u(dir.length, 4), u(end, 4), u(0, 2)]);
  };
}
