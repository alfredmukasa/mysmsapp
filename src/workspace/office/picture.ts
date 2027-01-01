/** Pictures inside Office files: what they are, and how to hand them on without spoiling them. */
import { loadBitmap } from '../images';

export type PictureKind = 'png' | 'jpg' | 'gif' | 'bmp';
/** The bytes as they are in the file whenever Word and PDF can show them. Crops are parts of the whole, from 0 to 1. */
export type Picture = { data: Uint8Array; type: PictureKind; width: number; height: number; crop?: { left: number; top: number; right: number; bottom: number } };

/** A picture this large would fill up the memory of the phone or computer. */
const MOST = 80_000_000;
export const MIME: Record<PictureKind, string> = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp' };
export const blobOf = (p: Pick<Picture, 'data' | 'type'>) => new Blob([p.data as BlobPart], { type: MIME[p.type] });

/** Kind and size from the first bytes, without opening the picture. */
export function measure(data: Uint8Array): { type: PictureKind | 'webp' | 'tiff' | 'svg' | 'metafile' | ''; width: number; height: number } {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength); const is = (...b: number[]) => b.every((x, i) => data[i] === x);
  const none = { width: 0, height: 0 };
  if (data.length < 12) return { type: '', ...none };
  if (is(0x89, 0x50, 0x4e, 0x47) && data.length > 24) return { type: 'png', width: v.getUint32(16), height: v.getUint32(20) };
  if (is(0x47, 0x49, 0x46)) return { type: 'gif', width: v.getUint16(6, true), height: v.getUint16(8, true) };
  if (is(0x42, 0x4d) && data.length > 26) return { type: 'bmp', width: Math.abs(v.getInt32(18, true)), height: Math.abs(v.getInt32(22, true)) };
  if (is(0xff, 0xd8)) {
    for (let i = 2; i + 9 < data.length;) {
      if (data[i] !== 0xff) { i += 1; continue; }
      const mark = data[i + 1];
      if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) return { type: 'jpg', width: v.getUint16(i + 7), height: v.getUint16(i + 5) };
      i += mark === 0xff ? 1 : mark === 0x01 || (mark >= 0xd0 && mark <= 0xd9) ? 2 : 2 + v.getUint16(i + 2);
    }
    return { type: 'jpg', ...none };
  }
  if (is(0x52, 0x49, 0x46, 0x46)) return { type: 'webp', ...none };
  if (is(0x49, 0x49, 0x2a) || is(0x4d, 0x4d, 0, 0x2a)) return { type: 'tiff', ...none };
  if (is(0xd7, 0xcd, 0xc6, 0x9a) || (is(1, 0, 0, 0) && v.getUint32(40 < data.length - 4 ? 40 : 0, true) === 0x464d4520) || is(1, 0, 9, 0)) return { type: 'metafile', ...none };
  if (/^\s*(<\?xml|<svg|<!DOCTYPE svg)/i.test(new TextDecoder().decode(data.subarray(0, 200)))) return { type: 'svg', ...none };
  return { type: '', ...none };
}

const png = async (c: HTMLCanvasElement) => new Uint8Array(await (await new Promise<Blob>((ok, no) => { c.toBlob((b) => (b ? ok(b) : no(new Error('too large'))), 'image/png'); })).arrayBuffer());

/** The picture as it was, or as a PNG of it when other programs can't show this kind. Throws words people can read. */
export async function usable(data: Uint8Array, { turn = 0, flipX = false, flipY = false, crop }: { /** In degrees, clockwise. */ turn?: number; flipX?: boolean; flipY?: boolean; crop?: Picture['crop'] } = {}): Promise<Picture> {
  const { type, width, height } = measure(data);
  if (type === 'metafile') throw new Error('it is in an old Windows format (WMF or EMF) that a browser can’t draw');
  if (!type) throw new Error('it is damaged, or not a kind of picture we know');
  if (width * height > MOST) throw new Error('it is too large to open here');
  const as = type === 'webp' || type === 'tiff' || type === 'svg' ? undefined : type;
  if (as && width && height && !turn && !flipX && !flipY) return { data, type: as, width, height, crop };
  const file = new File([data as BlobPart], `picture.${type}`, { type: type === 'svg' ? 'image/svg+xml' : type === 'jpg' ? 'image/jpeg' : `image/${type}` });
  const bitmap = await loadBitmap(file).catch(() => { throw new Error('it is damaged'); });
  try {
    if (bitmap.width * bitmap.height > MOST) throw new Error('it is too large to open here');
    const c = crop ?? { left: 0, top: 0, right: 0, bottom: 0 };
    const [w, h] = [bitmap.width * (1 - c.left - c.right), bitmap.height * (1 - c.top - c.bottom)];
    const a = (turn * Math.PI) / 180; const [cos, sin] = [Math.abs(Math.cos(a)), Math.abs(Math.sin(a))];
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w * cos + h * sin)), height: Math.max(1, Math.round(w * sin + h * cos)) });
    const g = canvas.getContext('2d')!; g.imageSmoothingQuality = 'high';
    g.translate(canvas.width / 2, canvas.height / 2); g.rotate(a); g.scale(flipX ? -1 : 1, flipY ? -1 : 1);
    g.drawImage(bitmap, bitmap.width * c.left, bitmap.height * c.top, w, h, -w / 2, -h / 2, w, h);
    return { data: await png(canvas), type: 'png', width: canvas.width, height: canvas.height };
  } finally { bitmap.close(); }
}
