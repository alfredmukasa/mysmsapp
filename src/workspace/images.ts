/** Opening, resizing, cropping and saving pictures on the person's own device. */

/** Inside the size, trimmed to it, with edges added around it, or stretched. */
export type Fit = 'max' | 'crop' | 'pad' | 'scale';
export type Box = { x: number; y: number; width: number; height: number };
export type PictureType = 'image/png' | 'image/jpeg' | 'image/webp';

const SAFE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const extFor = (type: string) => (type === 'image/jpeg' ? 'jpg' : type.split('/')[1] || 'png');
/** Some browsers, such as Safari, can open WebP but not write it. They hand back a PNG without saying so. */
let webp: boolean | undefined;
const writesWebp = () => (webp ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).toDataURL('image/webp').startsWith('data:image/webp'));
/** The type to save a picture as when the person did not ask for another one. A photo from an iPhone becomes a JPG, not a huge PNG. */
export const outType = (file: File): PictureType => (file.type === 'image/webp' && !writesWebp() ? 'image/png' : SAFE_TYPES.includes(file.type) ? file.type : /\.(heic|heif)$/i.test(file.name) || /hei[cf]/.test(file.type) ? 'image/jpeg' : 'image/png') as PictureType;

export const newCanvas = (width: number, height: number) => {
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) });
  const g = canvas.getContext('2d');
  if (!g) throw new Error('This browser could not make room for a picture this large.');
  g.imageSmoothingQuality = 'high';
  return { canvas, g };
};

export const canvasToBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => {
    if (!blob) reject(new Error('That size is too large for this browser. Try a smaller one.'));
    else if (blob.type !== type) reject(new Error('This browser can’t save WebP pictures. Choose JPG or PNG.'));
    else resolve(blob);
  }, type, quality));

/* ---- opening ---- */

const starts = (b: Uint8Array, ...want: number[]) => want.every((v, i) => b[i] === v);

/** Every page of a scanned TIFF. */
async function openTiff(file: File): Promise<ImageBitmap[]> {
  const { default: UTIF } = await import('utif2');
  const data = await file.arrayBuffer();
  const pages: ImageBitmap[] = [];
  for (const page of UTIF.decode(data)) {
    if (!page.t256 || !page.t257) continue; // notes about the file, not a page
    UTIF.decodeImage(data, page);
    if (page.width && page.height) pages.push(await createImageBitmap(new ImageData(new Uint8ClampedArray(UTIF.toRGBA8(page)), page.width, page.height)));
  }
  return pages;
}

async function openSvg(file: File): Promise<ImageBitmap> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const { canvas, g } = newCanvas(img.naturalWidth || 1024, img.naturalHeight || 1024);
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await createImageBitmap(canvas);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Opens anything the browser can show, plus iPhone photos (HEIC) and scans (TIFF). Most pictures are one page. */
export async function loadPages(file: File): Promise<ImageBitmap[]> {
  const wrong = `${file.name}: this picture can’t be opened. It may be damaged, or not really a picture.`;
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) return [await openSvg(file).catch(() => { throw new Error(wrong); })];
  const direct = await createImageBitmap(file).catch(() => null);
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const tiff = starts(head, 0x49, 0x49, 0x2a) || starts(head, 0x4d, 0x4d, 0, 0x2a);
  if (direct && !tiff) return [direct];
  try {
    if (tiff) { const pages = await openTiff(file); if (pages.length) { direct?.close(); return pages; } }
    // “ftyp” marks the family of files iPhones save photos in.
    else if (String.fromCharCode(...head.slice(4, 8)) === 'ftyp') { const { heicTo } = await import('heic-to/csp'); return [await heicTo({ blob: file, type: 'bitmap' })]; }
  } catch { /* the plain message below */ }
  if (direct) return [direct];
  throw new Error(wrong);
}

export async function loadBitmap(file: File): Promise<ImageBitmap> {
  const [first, ...rest] = await loadPages(file);
  rest.forEach((b) => b.close());
  return first;
}

export async function imageSize(file: File): Promise<{ width: number; height: number } | null> {
  try {
    const { width, height, bitmap } = await loadBitmap(file).then((b) => ({ width: b.width, height: b.height, bitmap: b }));
    bitmap.close();
    return { width, height };
  } catch { return null; }
}

/* ---- changing ---- */

type Shaped = { width: number; height: number; /** The part of the original that is kept. */ crop: Box; /** Where it goes, when edges are added around it. */ into?: Box };
/** What the picture becomes when it is fitted to a size. */
export function plan(sw: number, sh: number, { width, height, fit = 'max', grow = true }: { width?: number; height?: number; fit?: Fit; /** False: never larger than it is. */ grow?: boolean }): Shaped {
  const whole = { x: 0, y: 0, width: sw, height: sh };
  const px = (n: number) => Math.max(1, Math.round(n));
  const top = grow ? Infinity : 1;
  if (width && height) {
    if (fit === 'scale') return { width: grow ? width : Math.min(width, sw), height: grow ? height : Math.min(height, sh), crop: whole };
    if (fit === 'crop') {
      const r = Math.min(sw / width, sh / height);
      const cw = width * r; const ch = height * r;
      const crop = { x: (sw - cw) / 2, y: (sh - ch) / 2, width: cw, height: ch };
      return !grow && r < 1 ? { width: px(cw), height: px(ch), crop } : { width, height, crop };
    }
    const r = Math.min(width / sw, height / sh, top);
    const [w, h] = [px(sw * r), px(sh * r)];
    return fit === 'pad' ? { width, height, crop: whole, into: { x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), width: w, height: h } } : { width: w, height: h, crop: whole };
  }
  const r = Math.min(width ? width / sw : height ? height / sh : 1, top);
  return { width: px(sw * r), height: px(sh * r), crop: whole };
}

/** Which way up a picture is: turned clockwise by quarters, then mirrored, then straightened by a few degrees. */
export type Pose = { turn?: number; mirror?: boolean; tilt?: number };
type Picture = ImageBitmap | HTMLCanvasElement;
export function posed(source: Picture, { turn = 0, mirror = false, tilt = 0 }: Pose): HTMLCanvasElement {
  const flat = turn % 180 === 0;
  const { canvas, g } = newCanvas(flat ? source.width : source.height, flat ? source.height : source.width);
  const { width: w, height: h } = canvas;
  g.translate(w / 2, h / 2);
  if (tilt) {
    // Drawn a little larger, so that no empty corners show.
    const a = (Math.abs(tilt) * Math.PI) / 180;
    const zoom = Math.cos(a) + Math.sin(a) * Math.max(w / h, h / w);
    g.scale(zoom, zoom);
    g.rotate((tilt * Math.PI) / 180);
  }
  if (mirror) g.scale(-1, 1);
  g.rotate((turn * Math.PI) / 180);
  g.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

/** Making a picture much smaller in one jump looks jagged, so halve it until it is close. */
function draw(source: Picture, { width, height, crop, into = { x: 0, y: 0, width, height } }: Shaped, background?: string): HTMLCanvasElement {
  let from = source;
  let box = crop;
  while (box.width > into.width * 2.2 && box.height > into.height * 2.2) {
    const { canvas, g } = newCanvas(box.width / 2, box.height / 2);
    g.drawImage(from, box.x, box.y, box.width, box.height, 0, 0, canvas.width, canvas.height);
    from = canvas; box = { x: 0, y: 0, width: canvas.width, height: canvas.height };
  }
  const { canvas, g } = newCanvas(width, height);
  if (background) { g.fillStyle = background; g.fillRect(0, 0, canvas.width, canvas.height); }
  g.drawImage(from, box.x, box.y, box.width, box.height, into.x, into.y, into.width, into.height);
  return canvas;
}

const MAX_SIDE = 16000;
export type ImageJob = Pose & {
  width?: number; height?: number; fit?: Fit; grow?: boolean;
  /** The part to keep, measured after the picture is turned. */
  crop?: Box;
  type: string; quality?: number;
  /** Behind see-through areas of a JPG, and the colour of added edges. */
  background?: string;
  /** Dots per inch, so it prints at the right size. */
  dpi?: number;
  /** The most bytes the file may have. The quality goes down until it fits; the size in pixels stays. */
  limit?: number;
};

/** The best quality that fits. When nothing does, the smallest there is. */
async function saveUnder(canvas: HTMLCanvasElement, type: string, quality: number, limit: number): Promise<Blob> {
  let best = await canvasToBlob(canvas, type, quality);
  if (best.size <= limit) return best;
  let [low, high] = [0.05, quality];
  best = await canvasToBlob(canvas, type, low);
  if (best.size > limit) return best;
  for (let i = 0; i < 7; i += 1) {
    const middle = (low + high) / 2;
    const blob = await canvasToBlob(canvas, type, middle);
    if (blob.size <= limit) { best = blob; low = middle; } else high = middle;
  }
  return best;
}

/** Saves a picture again with these changes. Hidden notes such as the place it was taken are left out. */
export async function processImage(file: File, ask: ImageJob | ((width: number, height: number) => ImageJob)): Promise<Blob> {
  const bitmap = await loadBitmap(file);
  try {
    const job = typeof ask === 'function' ? ask(bitmap.width, bitmap.height) : ask;
    const source = job.turn || job.mirror || job.tilt ? posed(bitmap, job) : bitmap;
    const part = job.crop ?? { x: 0, y: 0, width: source.width, height: source.height };
    const to = plan(part.width, part.height, job);
    if (Math.max(to.width, to.height) > MAX_SIDE) throw new Error(`Pictures can be up to ${MAX_SIDE.toLocaleString('en')} pixels on each side.`);
    // JPG has no see-through areas: without a colour behind them they would turn black.
    const behind = job.type === 'image/jpeg' || to.into ? job.background || '#ffffff' : undefined;
    const canvas = draw(source, { ...to, crop: { ...to.crop, x: to.crop.x + part.x, y: to.crop.y + part.y } }, behind);
    const blob = job.limit ? await saveUnder(canvas, job.type, job.quality ?? 0.92, job.limit) : await canvasToBlob(canvas, job.type, job.quality);
    return job.dpi ? await withDensity(blob, job.dpi) : blob;
  } finally {
    bitmap.close();
  }
}

/** The best-looking version that fits under a size: first a lower quality, then fewer pixels. */
export async function fitUnder(file: File, bytes: number, { background }: { background?: string } = {}): Promise<{ blob: Blob; width: number; height: number; reached: boolean }> {
  const bitmap = await loadBitmap(file);
  try {
    const whole = { x: 0, y: 0, width: bitmap.width, height: bitmap.height };
    let last: { blob: Blob; width: number; height: number } | null = null;
    const longest = Math.max(bitmap.width, bitmap.height);
    for (let side = Math.min(longest, 6000); ;) {
      const r = side / longest;
      const canvas = draw(bitmap, { width: bitmap.width * r, height: bitmap.height * r, crop: whole }, background || '#ffffff');
      let best: Blob | null = null;
      for (let low = 0.5, high = 0.95, i = 0; i < 6; i += 1) {
        const quality = i === 0 ? high : (low + high) / 2;
        const blob = await canvasToBlob(canvas, 'image/jpeg', quality);
        if (blob.size <= bytes) { if (!best || blob.size > best.size) best = blob; if (i === 0) break; low = quality; } else { high = quality; if (!last || blob.size < last.blob.size) last = { blob, width: canvas.width, height: canvas.height }; }
      }
      if (best) return { blob: best, width: canvas.width, height: canvas.height, reached: true };
      if (side <= 64) return { ...last!, reached: false };
      side = Math.max(64, Math.round(side * Math.min(0.85, Math.max(0.3, Math.sqrt(bytes / last!.blob.size)))));
    }
  } finally {
    bitmap.close();
  }
}

/* ---- print size ---- */

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (data: Uint8Array) => { let c = 0xffffffff; for (const b of data) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** Writes “dots per inch” into a JPG or PNG. Without it a print shop guesses the size on paper. */
export async function withDensity(blob: Blob, dpi: number): Promise<Blob> {
  const data = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(data.buffer);
  if (starts(data, 0xff, 0xd8, 0xff, 0xe0) && String.fromCharCode(...data.slice(6, 10)) === 'JFIF') {
    data[13] = 1; view.setUint16(14, dpi); view.setUint16(16, dpi);
    return new Blob([data], { type: blob.type });
  }
  if (!starts(data, 0x89, 0x50, 0x4e, 0x47)) return blob;
  const chunk = new Uint8Array(21); const c = new DataView(chunk.buffer);
  const perMetre = Math.round(dpi / 0.0254);
  c.setUint32(0, 9); chunk.set([0x70, 0x48, 0x59, 0x73], 4); c.setUint32(8, perMetre); c.setUint32(12, perMetre); chunk[16] = 1;
  c.setUint32(17, crc32(chunk.subarray(4, 17)));
  return new Blob([data.subarray(0, 33), chunk, data.subarray(33)], { type: blob.type }); // straight after the header
}
