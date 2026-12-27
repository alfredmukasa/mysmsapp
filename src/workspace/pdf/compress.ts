/**
 * Makes a PDF smaller by saving the pictures inside it again, at a sensible size. The words stay
 * real words, so the file can still be searched, copied from and read aloud.
 */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, decodePDFRawStream } from 'pdf-lib';
import { openPdf, sweep } from './core';

const N = (name: string) => PDFName.of(name);
type Step = { dpi: number; quality: number };
export const LEVELS = { light: { dpi: 220, quality: 0.82 }, balanced: { dpi: 150, quality: 0.7 }, strong: { dpi: 110, quality: 0.52 } } satisfies Record<string, Step>;
/** Below the last step scanned words become hard to read, so we stop there. */
const LADDER: Step[] = [LEVELS.light, LEVELS.balanced, { dpi: 125, quality: 0.6 }, LEVELS.strong, { dpi: 90, quality: 0.45 }];

/** A camera's turn and colour notes inside a JPEG are ignored by PDF, so they must be ignored here too. */
function plainJpeg(data: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [data.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= data.length && data[i] === 0xff && data[i + 1] !== 0xda) {
    const next = i + 2 + (data[i + 2] << 8) + data[i + 3];
    if (data[i + 1] !== 0xe1 && data[i + 1] !== 0xe2) parts.push(data.subarray(i, next));
    i = next;
  }
  parts.push(data.subarray(i));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

async function inflate(stream: PDFRawStream): Promise<Uint8Array> {
  try {
    return new Uint8Array(await new Response(new Blob([stream.contents]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  } catch {
    return decodePDFRawStream(stream).decode();
  }
}

/** Undo the “difference from the pixel before” step that many files add before zipping. */
function unpredict(data: Uint8Array, predictor: number, width: number, height: number, channels: number): Uint8Array | null {
  const row = width * channels;
  if (predictor < 2) return data;
  if (predictor === 2) {
    for (let y = 0; y < height; y += 1) for (let x = channels; x < row; x += 1) data[y * row + x] = (data[y * row + x] + data[y * row + x - channels]) & 255;
    return data;
  }
  if (data.length < (row + 1) * height) return null;
  const out = new Uint8Array(row * height);
  for (let y = 0; y < height; y += 1) {
    const kind = data[y * (row + 1)]; const from = y * (row + 1) + 1; const to = y * row;
    for (let x = 0; x < row; x += 1) {
      const a = x >= channels ? out[to + x - channels] : 0; const b = y ? out[to + x - row] : 0; const c = x >= channels && y ? out[to + x - row - channels] : 0;
      let add = 0;
      if (kind === 1) add = a; else if (kind === 2) add = b; else if (kind === 3) add = (a + b) >> 1;
      else if (kind === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[to + x] = (data[from + x] + add) & 255;
    }
  }
  return out;
}

const num = (d: PDFDict, key: string) => { const v = d.lookup(N(key)); return v instanceof PDFNumber ? v.asNumber() : 0; };

/** How many colour channels, for the plain kinds of colour only. 0 means “leave this picture alone”. */
function channelsOf(dict: PDFDict): number {
  const cs = dict.lookup(N('ColorSpace'));
  if (cs === N('DeviceRGB')) return 3;
  if (cs === N('DeviceGray')) return 1;
  if (cs instanceof PDFArray) {
    const kind = cs.lookup(0);
    if (kind === N('CalRGB')) return 3;
    if (kind === N('CalGray')) return 1;
    if (kind === N('ICCBased')) { const profile = cs.lookup(1); const n = profile instanceof PDFRawStream ? num(profile.dict, 'N') : 0; return n === 3 || n === 1 ? n : 0; }
  }
  return 0;
}

async function shrinkPicture(doc: PDFDocument, ref: PDFRef, stream: PDFRawStream, step: Step, longSide: number): Promise<void> {
  const { dict } = stream;
  const width = num(dict, 'Width'); const height = num(dict, 'Height'); const channels = channelsOf(dict);
  if (!channels || width * height > 120e6 || width * height < 64 * 64 || num(dict, 'BitsPerComponent') !== 8) return;
  if (dict.has(N('Decode')) || dict.lookup(N('ImageMask'))?.toString() === 'true' || dict.lookup(N('Mask')) instanceof PDFArray) return;
  const soft = dict.lookup(N('SMask'));
  if (soft instanceof PDFRawStream && soft.dict.has(N('Matte'))) return;
  let filter = dict.lookup(N('Filter'));
  let parms = dict.lookup(N('DecodeParms'));
  if (filter instanceof PDFArray) { if (filter.size() !== 1) return; filter = filter.lookup(0); if (parms instanceof PDFArray) parms = parms.lookup(0); }

  let bitmap: ImageBitmap;
  if (filter === N('DCTDecode')) {
    if (parms instanceof PDFDict && parms.has(N('ColorTransform'))) return;
    bitmap = await createImageBitmap(new Blob([plainJpeg(stream.contents)], { type: 'image/jpeg' }), { colorSpaceConversion: 'none' });
  } else if (filter === N('FlateDecode')) {
    const p = parms instanceof PDFDict ? parms : undefined;
    const raw = unpredict(await inflate(stream), p ? num(p, 'Predictor') : 0, width, height, channels);
    if (!raw || raw.length < width * height * channels) return;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0, j = 0; j < rgba.length; i += channels, j += 4) { rgba[j] = raw[i]; rgba[j + 1] = raw[channels === 3 ? i + 1 : i]; rgba[j + 2] = raw[channels === 3 ? i + 2 : i]; rgba[j + 3] = 255; }
    bitmap = await createImageBitmap(new ImageData(rgba, width, height));
  } else return;

  const scale = Math.min(1, longSide / Math.max(bitmap.width, bitmap.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
  const g = canvas.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', step.quality));
  canvas.width = 0;
  if (!blob || blob.size > stream.contents.length * 0.92) return;
  const next = dict.clone(doc.context);
  next.set(N('Filter'), N('DCTDecode')); next.delete(N('DecodeParms'));
  next.set(N('Width'), PDFNumber.of(Math.max(1, Math.round(width * scale)))); next.set(N('Height'), PDFNumber.of(Math.max(1, Math.round(height * scale))));
  if (channels === 1) next.set(N('ColorSpace'), N('DeviceRGB')); // a browser always writes three channels
  next.set(N('Length'), PDFNumber.of(blob.size));
  doc.context.assign(ref, PDFRawStream.of(next, new Uint8Array(await blob.arrayBuffer())));
}

async function attempt(file: File, step: Step, onProgress: (part: number) => void): Promise<Uint8Array> {
  const doc = await openPdf(file);
  sweep(doc);
  const objects = doc.context.enumerateIndirectObjects();
  const masks = new Set(objects.flatMap(([, o]) => (o instanceof PDFRawStream ? [o.dict.get(N('SMask')), o.dict.get(N('Mask'))] : [])));
  const pictures = objects.filter((e): e is [PDFRef, PDFRawStream] => e[1] instanceof PDFRawStream && e[1].dict.get(N('Subtype')) === N('Image') && !masks.has(e[0]));
  // How big a picture that fills the largest page needs to be.
  const inches = Math.max(...doc.getPages().map((p) => Math.max(p.getWidth(), p.getHeight()))) / 72;
  const longSide = Math.min(6000, Math.round(inches * step.dpi));
  for (const [i, [ref, stream]] of pictures.entries()) {
    await shrinkPicture(doc, ref, stream, step, longSide).catch(() => { /* an odd picture stays as it is */ });
    onProgress((i + 1) / pictures.length);
  }
  return doc.save({ useObjectStreams: true });
}

export type Shrunk = { bytes: Uint8Array | null; /** False when a size was asked for and could not be reached. */ reached: boolean };

/** `target` is in bytes. Never gives back a file that is larger than the original. */
export async function compressPdf(file: File, { level, target }: { level: keyof typeof LEVELS; target?: number }, onProgress?: (pct: number) => void): Promise<Shrunk> {
  if (target && file.size <= target) return { bytes: null, reached: true };
  const steps = target ? LADDER : [LEVELS[level]];
  let best: Uint8Array | null = null;
  for (const [i, step] of steps.entries()) {
    const bytes = await attempt(file, step, (part) => onProgress?.(Math.round(((i + part) / steps.length) * 95)));
    if (bytes.length < (best?.length ?? file.size)) best = bytes;
    if (target && best && best.length <= target) return { bytes: best, reached: true };
  }
  // A saving under 1% is not worth a changed file.
  return { bytes: best && best.length < file.size * 0.99 ? best : null, reached: !target };
}
