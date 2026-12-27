/** Opening, resizing, cropping and saving pictures on the person's own device. */

export type Fit = 'max' | 'crop' | 'scale';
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

/** What the picture becomes when it is fitted to a size. `crop` is the part of the original that is kept. */
export function plan(sw: number, sh: number, { width, height, fit = 'max' }: { width?: number; height?: number; fit?: Fit }): { width: number; height: number; crop: Box } {
  const whole = { x: 0, y: 0, width: sw, height: sh };
  if (width && height) {
    if (fit === 'scale') return { width, height, crop: whole };
    if (fit === 'crop') {
      const r = Math.min(sw / width, sh / height);
      const cw = width * r; const ch = height * r;
      return { width, height, crop: { x: (sw - cw) / 2, y: (sh - ch) / 2, width: cw, height: ch } };
    }
    const r = Math.min(width / sw, height / sh);
    return { width: Math.max(1, Math.round(sw * r)), height: Math.max(1, Math.round(sh * r)), crop: whole };
  }
  const r = width ? width / sw : height ? height / sh : 1;
  return { width: Math.max(1, Math.round(width || sw * r)), height: Math.max(1, Math.round(height || sh * r)), crop: whole };
}

/** Making a picture much smaller in one jump looks jagged, so halve it until it is close. */
function draw(source: ImageBitmap | HTMLCanvasElement, crop: Box, width: number, height: number, background?: string): HTMLCanvasElement {
  let from: ImageBitmap | HTMLCanvasElement = source;
  let box = crop;
  while (box.width > width * 2.2 && box.height > height * 2.2) {
    const { canvas, g } = newCanvas(box.width / 2, box.height / 2);
    g.drawImage(from, box.x, box.y, box.width, box.height, 0, 0, canvas.width, canvas.height);
    from = canvas; box = { x: 0, y: 0, width: canvas.width, height: canvas.height };
  }
  const { canvas, g } = newCanvas(width, height);
  if (background) { g.fillStyle = background; g.fillRect(0, 0, canvas.width, canvas.height); }
  g.drawImage(from, box.x, box.y, box.width, box.height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const MAX_SIDE = 16000;
export type ImageJob = { width?: number; height?: number; fit?: Fit; /** Clockwise. */ angle?: number; crop?: Box; type: string; quality?: number; background?: string; /** Dots per inch, so it prints at the right size. */ dpi?: number };

/** Saves a picture again with these changes. Hidden notes such as the place it was taken are left out. */
export async function processImage(file: File, ask: ImageJob | ((width: number, height: number) => ImageJob)): Promise<Blob> {
  const bitmap = await loadBitmap(file);
  try {
    const job = typeof ask === 'function' ? ask(bitmap.width, bitmap.height) : ask;
    const part = job.crop ?? { x: 0, y: 0, width: bitmap.width, height: bitmap.height };
    const to = plan(part.width, part.height, job);
    if (Math.max(to.width, to.height) > MAX_SIDE) throw new Error(`Pictures can be up to ${MAX_SIDE.toLocaleString('en')} pixels on each side.`);
    // JPG has no see-through areas: without a colour behind them they would turn black.
    const behind = job.type === 'image/jpeg' ? job.background || '#ffffff' : undefined;
    let canvas = draw(bitmap, { ...to.crop, x: to.crop.x + part.x, y: to.crop.y + part.y }, to.width, to.height, behind);
    const angle = (((job.angle ?? 0) % 360) + 360) % 360;
    if (angle) {
      const flat = angle % 180 === 0;
      const turned = newCanvas(flat ? canvas.width : canvas.height, flat ? canvas.height : canvas.width);
      turned.g.translate(turned.canvas.width / 2, turned.canvas.height / 2);
      turned.g.rotate((angle * Math.PI) / 180);
      turned.g.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
      canvas = turned.canvas;
    }
    const blob = await canvasToBlob(canvas, job.type, job.quality);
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
      const canvas = draw(bitmap, whole, bitmap.width * r, bitmap.height * r, background || '#ffffff');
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

/* ---- sizes people ask for ---- */

export type Preset = { id: string; label: string; width: number; height: number; dpi?: number };
export const SCREEN_SIZES: Preset[] = [
  { id: 'fhd', label: 'Full HD · 1920 × 1080', width: 1920, height: 1080 },
  { id: 'hd', label: 'HD · 1280 × 720', width: 1280, height: 720 },
  { id: 'square', label: 'Square post · 1080 × 1080', width: 1080, height: 1080 },
  { id: 'portrait', label: 'Portrait post · 1080 × 1350', width: 1080, height: 1350 },
  { id: 'story', label: 'Story · 1080 × 1920', width: 1080, height: 1920 },
];
export const PRINT_SIZES: Preset[] = [
  { id: '4x6', label: '4 × 6 in', width: 1200, height: 1800, dpi: 300 },
  { id: '5x7', label: '5 × 7 in', width: 1500, height: 2100, dpi: 300 },
  { id: '8x10', label: '8 × 10 in', width: 2400, height: 3000, dpi: 300 },
  { id: 'a4', label: 'A4 · 21 × 29.7 cm', width: 2480, height: 3508, dpi: 300 },
  { id: 'letter', label: 'Letter · 8.5 × 11 in', width: 2550, height: 3300, dpi: 300 },
];
