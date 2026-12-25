import React from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Combine,
  Scissors,
  Minimize2,
  FileText,
  FileType,
  FileUp,
  Replace,
  Scaling,
  Gauge,
  RotateCw,
  ScanText,
} from 'lucide-react';
import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import mammoth from 'mammoth';
import { jsPDF } from 'jspdf';
import { convertOnServer } from '../api/client';
// Text recognition runs from this site's own files, never from another server.
import ocrWorker from 'tesseract.js/dist/worker.min.js?url';
import ocrCore from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';
import ocrCorePlain from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';

/** A tiny program that only browsers with the faster (SIMD) instructions accept. */
const hasSimd = () => WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));

/* One worker, set once, reused by every pdfjs call. */
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

export type FileKind = 'pdf' | 'docx' | 'image' | 'server';
export type CategoryId = 'documents' | 'images';

export type ToolOptions = {
  format: 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf';
  pageRange: string;
  quality: number;
  width: string;
  height: string;
  fit: 'max' | 'crop' | 'scale';
  background: string;
  angle: '90' | '180' | '270';
};

export const defaultOptions: ToolOptions = {
  format: 'image/jpeg',
  pageRange: '',
  quality: 0.85,
  width: '',
  height: '',
  fit: 'max',
  background: '#ffffff',
  angle: '90',
};

export type ToolOutput = { name: string; blob: Blob; url: string };
export type ToolResult = {
  outputs: ToolOutput[];
  text?: string;
  message: string;
  failures?: string[];
  inputBytes?: number;
};

export type RunContext = {
  options: ToolOptions;
  onProgress?: (pct: number) => void;
};

type ControlProps = {
  options: ToolOptions;
  set: (patch: Partial<ToolOptions>) => void;
};

export type ToolAction = {
  id: string;
  kind: FileKind;
  category: CategoryId;
  label: string;
  hint: string;
  Icon: LucideIcon;
  multiple?: boolean;
  minFiles?: number;
  run: (files: File[], ctx: RunContext) => Promise<ToolResult>;
  Controls?: React.FC<ControlProps>;
};

/* ---- helpers ---- */

const out = (name: string, blob: Blob): ToolOutput => ({
  name,
  blob,
  url: URL.createObjectURL(blob),
});

const stem = (name: string) => name.replace(/\.[^.]+$/, '');

const canvasToBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Image creation failed'))),
      type,
      quality,
    ),
  );

const parsePages = (input: string, count: number): number[] => {
  if (!input.trim()) return Array.from({ length: count }, (_, i) => i);
  const indexes = new Set<number>();
  for (const part of input.split(',')) {
    const token = part.trim();
    if (!token) continue;
    const range = token.match(/^(\d+)\s*-\s*(\d+)$/);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      for (let n = Math.min(a, b); n <= Math.max(a, b); n += 1) indexes.add(n - 1);
    } else {
      indexes.add(Number(token) - 1);
    }
  }
  return [...indexes].filter((i) => Number.isInteger(i) && i >= 0 && i < count).sort((a, b) => a - b);
};

/* Minimal RTF so the text opens cleanly in Word / Pages. */
const toRtf = (text: string) => {
  let body = '';
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '\\' || ch === '{' || ch === '}') body += `\\${ch}`;
    else if (ch === '\n') body += '\\par\n';
    else if (ch === '\t') body += '\\tab ';
    else if (code > 127) body += `\\u${code}?`;
    else body += ch;
  }
  return `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Helvetica;}}\\fs24\n${body}\n}`;
};

/* Render one already-opened pdfjs page to a canvas. */
const renderPageCanvas = async (
  page: Awaited<ReturnType<pdfjsLib.PDFDocumentProxy['getPage']>>,
  scale: number,
): Promise<HTMLCanvasElement> => {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  await page.render({ canvasContext: context, viewport }).promise;
  return canvas;
};

/* Shared preview: render the first PDF page to a data URL + page count.
   getDocument detaches the buffer it is given, so each call reads a fresh one. */
export const pdfPreview = async (file: File): Promise<{ src: string; pages: number }> => {
  const doc = await pdfjsLib.getDocument({ isEvalSupported: false, data: await file.arrayBuffer() }).promise;
  const page = await doc.getPage(1);
  const canvas = await renderPageCanvas(page, 1.3);
  return { src: canvas.toDataURL('image/png'), pages: doc.numPages };
};

/* Shared preview: extract plain text from a .docx. */
export const docxPreview = async (file: File): Promise<string> => {
  const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return result.value.trim();
};

/* ---- option controls ---- */

const PageControl: React.FC<ControlProps> = ({ options, set }) => (
  <label className="tw-field is-wide">
    <span>Pages (blank = all)</span>
    <input
      className="form-control"
      value={options.pageRange}
      onChange={(e) => set({ pageRange: e.target.value })}
      placeholder="e.g. 1-3, 5"
    />
  </label>
);

const QualityControl: React.FC<ControlProps> = ({ options, set }) => (
  <label className="tw-field is-wide">
    <span>Quality <b>{Math.round(options.quality * 100)}%</b></span>
    <input
      className="form-range"
      style={{ '--fill': `${((options.quality - 0.1) / 0.9) * 100}%` } as React.CSSProperties}
      type="range"
      min={0.1}
      max={1}
      step={0.05}
      value={options.quality}
      onChange={(e) => set({ quality: Number(e.target.value) })}
    />
  </label>
);

const WidthControl: React.FC<ControlProps> = ({ options, set }) => (
  <label className="tw-field">
    <span>Width in pixels</span>
    <input
      className="form-control"
      type="number"
      min={1}
      value={options.width}
      onChange={(e) => set({ width: e.target.value })}
      placeholder="e.g. 1200"
    />
  </label>
);

const AngleControl: React.FC<ControlProps> = ({ options, set }) => (
  <label className="tw-field is-wide is-line">
    <span>Rotate by</span>
    <select
      className="form-select"
      value={options.angle}
      onChange={(e) => set({ angle: e.target.value as ToolOptions['angle'] })}
    >
      <option value="90">90° right</option>
      <option value="180">180°</option>
      <option value="270">90° left</option>
    </select>
  </label>
);

const HeightControl: React.FC<ControlProps> = ({ options, set }) => (
  <label className="tw-field">
    <span>Height in pixels</span>
    <input
      className="form-control"
      type="number"
      min={1}
      value={options.height}
      onChange={(e) => set({ height: e.target.value })}
      placeholder="auto"
    />
  </label>
);

const FitControl: React.FC<ControlProps> = ({ options, set }) => (
  <label className="tw-field is-wide is-line">
    <span>Fit to that size</span>
    <select
      className="form-select"
      value={options.fit}
      onChange={(e) => set({ fit: e.target.value as ToolOptions['fit'] })}
    >
      <option value="max">Fit inside (keep ratio)</option>
      <option value="crop">Fill and crop</option>
      <option value="scale">Stretch to exact size</option>
    </select>
  </label>
);

const BackgroundControl: React.FC<ControlProps> = ({ options, set }) => (
  <label className="tw-field is-wide is-line">
    <span>Colour behind transparent areas</span>
    <input
      className="form-control form-control-color"
      type="color"
      value={options.background}
      onChange={(e) => set({ background: e.target.value })}
    />
  </label>
);

/* How to fit the picture only matters once both sides are given. */
const bothSet = ({ options }: ControlProps) => Number(options.width) > 0 && Number(options.height) > 0;

const ConvertControls: React.FC<ControlProps> = (props) => (
  <>
    {props.options.format !== 'image/png' && <QualityControl {...props} />}
    <WidthControl {...props} />
    <HeightControl {...props} />
    {bothSet(props) && <FitControl {...props} />}
    {props.options.format === 'image/jpeg' && <BackgroundControl {...props} />}
  </>
);

const ResizeControls: React.FC<ControlProps> = (props) => (
  <>
    <WidthControl {...props} />
    <HeightControl {...props} />
    {bothSet(props) && <FitControl {...props} />}
    <BackgroundControl {...props} />
  </>
);

const ServerControls: React.FC<ControlProps> = (props) => (
  <>
    {(props.options.format === 'image/jpeg' || props.options.format === 'image/webp') && <QualityControl {...props} />}
    {props.options.format !== 'application/pdf' && <WidthControl {...props} />}
  </>
);

const extFor = (type: string) => (type === 'image/jpeg' ? 'jpg' : type.split('/')[1] || 'png');
const SAFE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const outType = (file: File) => (SAFE_TYPES.includes(file.type) ? file.type : 'image/png');

/* Decode anything the browser can show. SVG goes through <img> so it rasterises at its own size. */
const loadBitmap = async (file: File): Promise<ImageBitmap> => {
  const isSvg = file.type === 'image/svg+xml' || /\.svgz?$/i.test(file.name);
  try {
    if (!isSvg) return await createImageBitmap(file);
  } catch {
    /* fall through to the friendly error below */
  }
  if (isSvg) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const w = img.naturalWidth || 1024;
      const h = img.naturalHeight || 1024;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d')?.drawImage(img, 0, 0, w, h);
      return await createImageBitmap(c);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  throw new Error(`${file.name}: this browser can't read that image format.`);
};

/* Paint a canvas onto a solid background so JPEG never turns transparency black. */
const flatten = (src: HTMLCanvasElement, background: string): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, 0, 0);
  return c;
};

/* Run one job per file; a bad file is reported, not fatal. */
const perFile = async (
  files: File[],
  job: (file: File) => Promise<ToolOutput[]>,
  onProgress?: (pct: number) => void,
) => {
  const outputs: ToolOutput[] = [];
  const failures: string[] = [];
  for (let i = 0; i < files.length; i += 1) {
    try {
      outputs.push(...(await job(files[i])));
    } catch (e) {
      failures.push(e instanceof Error ? e.message : `${files[i].name}: failed`);
    }
    onProgress?.(Math.round(((i + 1) / files.length) * 100));
  }
  return { outputs, failures };
};

const summary = (verb: string, done: number, failed: number) =>
  `${verb} ${done} file${done === 1 ? '' : 's'}${failed ? `, ${failed} failed` : ''}.`;

/* Draw an image file to a canvas, optionally resized / rotated, and return a blob. */
type ImageJob = {
  width?: number;
  height?: number;
  fit?: ToolOptions['fit'];
  angle?: number;
  type: string;
  quality?: number;
  background?: string;
};

const processImage = async (file: File, opts: ImageJob): Promise<Blob> => {
  const bitmap = await loadBitmap(file);
  const sw = bitmap.width;
  const sh = bitmap.height;
  let w = sw;
  let h = sh;
  let crop = false;
  const tw = opts.width && opts.width > 0 ? opts.width : 0;
  const th = opts.height && opts.height > 0 ? opts.height : 0;
  if (tw && th) {
    if (opts.fit === 'scale') {
      w = tw;
      h = th;
    } else if (opts.fit === 'crop') {
      w = tw;
      h = th;
      crop = true;
    } else {
      const r = Math.min(tw / sw, th / sh);
      w = Math.round(sw * r);
      h = Math.round(sh * r);
    }
  } else if (tw) {
    w = tw;
    h = Math.round(sh * (tw / sw));
  } else if (th) {
    h = th;
    w = Math.round(sw * (th / sh));
  }
  const angle = (((opts.angle ?? 0) % 360) + 360) % 360;
  const swap = angle === 90 || angle === 270;
  const canvas = document.createElement('canvas');
  canvas.width = swap ? h : w;
  canvas.height = swap ? w : h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.imageSmoothingQuality = 'high';
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((angle * Math.PI) / 180);
  if (crop) {
    const scale = Math.max(w / sw, h / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    ctx.drawImage(bitmap, -dw / 2, -dh / 2, dw, dh);
  } else {
    ctx.drawImage(bitmap, -w / 2, -h / 2, w, h);
  }
  ctx.restore();
  bitmap.close();
  const final = opts.type === 'image/jpeg' ? flatten(canvas, opts.background || '#ffffff') : canvas;
  return canvasToBlob(final, opts.type, opts.quality);
};

const sizeOpts = (o: ToolOptions) => ({
  width: Number(o.width) || undefined,
  height: Number(o.height) || undefined,
  fit: o.fit,
  background: o.background,
});

/* ---- actions ---- */

export const actions: ToolAction[] = [
  /* Documents · PDF */
  {
    id: 'merge',
    kind: 'pdf',
    category: 'documents',
    label: 'Merge PDFs',
    hint: 'Combine files into one',
    Icon: Combine,
    multiple: true,
    minFiles: 2,
    run: async (files) => {
      const output = await PDFDocument.create();
      for (const file of files) {
        const source = await PDFDocument.load(await file.arrayBuffer());
        const pages = await output.copyPages(source, source.getPageIndices());
        pages.forEach((page) => output.addPage(page));
      }
      const bytes = await output.save();
      return {
        outputs: [out('merged.pdf', new Blob([bytes], { type: 'application/pdf' }))],
        message: `Merged ${files.length} files into one PDF.`,
      };
    },
  },
  {
    id: 'split',
    kind: 'pdf',
    category: 'documents',
    label: 'Split PDF',
    hint: 'One file per page',
    Icon: Scissors,
    Controls: PageControl,
    run: async (files, { options }) => {
      const source = await PDFDocument.load(await files[0].arrayBuffer());
      const indexes = parsePages(options.pageRange, source.getPageCount());
      if (!indexes.length) throw new Error('Enter valid 1-based page numbers.');
      const outputs: ToolOutput[] = [];
      for (const index of indexes) {
        const doc = await PDFDocument.create();
        const [page] = await doc.copyPages(source, [index]);
        doc.addPage(page);
        const bytes = await doc.save();
        outputs.push(out(`page-${index + 1}.pdf`, new Blob([bytes], { type: 'application/pdf' })));
      }
      return { outputs, message: `Created ${outputs.length} PDF${outputs.length === 1 ? '' : 's'}.` };
    },
  },
  {
    id: 'compress',
    kind: 'pdf',
    category: 'documents',
    label: 'Compress PDF',
    hint: 'Re-save compactly',
    Icon: Minimize2,
    run: async (files) => {
      const source = await PDFDocument.load(await files[0].arrayBuffer(), { updateMetadata: false });
      const bytes = await source.save({ useObjectStreams: true });
      return {
        outputs: [out(`compact-${files[0].name}`, new Blob([bytes], { type: 'application/pdf' }))],
        message: 'Re-saved with compact object streams.',
      };
    },
  },
  {
    id: 'to-text',
    kind: 'pdf',
    category: 'documents',
    label: 'PDF to text',
    hint: 'Extract as .txt',
    Icon: FileText,
    run: async (files, { onProgress }) => {
      const buffer = await files[0].arrayBuffer();
      const doc = await pdfjsLib.getDocument({ isEvalSupported: false, data: buffer.slice(0) }).promise;
      const sections: string[] = [];
      for (let n = 1; n <= doc.numPages; n += 1) {
        const page = await doc.getPage(n);
        const content = await page.getTextContent();
        sections.push(content.items.map((i) => ('str' in i ? i.str : '')).join(' '));
        onProgress?.(Math.round((n / doc.numPages) * 100));
      }
      const text = sections.join('\n\n').trim();
      return {
        outputs: [out(`${stem(files[0].name)}.txt`, new Blob([text], { type: 'text/plain;charset=utf-8' }))],
        text,
        message: text ? 'Text extracted.' : 'No embedded text found — try PDF to text via OCR.',
      };
    },
  },
  {
    id: 'to-word',
    kind: 'pdf',
    category: 'documents',
    label: 'PDF to Word',
    hint: 'Text only · .rtf',
    Icon: FileType,
    run: async (files) => {
      const buffer = await files[0].arrayBuffer();
      const doc = await pdfjsLib.getDocument({ isEvalSupported: false, data: buffer.slice(0) }).promise;
      const sections: string[] = [];
      for (let n = 1; n <= doc.numPages; n += 1) {
        const page = await doc.getPage(n);
        const content = await page.getTextContent();
        sections.push(content.items.map((i) => ('str' in i ? i.str : '')).join(' '));
      }
      const text = sections.join('\n\n').trim();
      if (!text) throw new Error('No embedded text to place in a document.');
      return {
        outputs: [
          out(`${stem(files[0].name)}.rtf`, new Blob([toRtf(text)], { type: 'application/rtf' })),
        ],
        text,
        message: 'Saved as .rtf (text only) — opens in Word, Pages or Docs.',
      };
    },
  },
  /* Documents · Word */
  {
    id: 'word-to-pdf',
    kind: 'docx',
    category: 'documents',
    label: 'Word to PDF',
    hint: 'Convert .docx to PDF',
    Icon: FileUp,
    run: async (files) => {
      const result = await mammoth.extractRawText({ arrayBuffer: await files[0].arrayBuffer() });
      const pdf = new jsPDF();
      const lines = pdf.splitTextToSize(result.value || ' ', 180);
      let pages = 1;
      lines.forEach((line: string, index: number) => {
        if (index > 0 && index % 44 === 0) {
          pdf.addPage();
          pages += 1;
        }
        pdf.text(line, 15, 15 + (index % 44) * 6);
      });
      const blob = pdf.output('blob');
      return {
        outputs: [out(`${stem(files[0].name)}.pdf`, blob)],
        message: `Converted ${pages} page${pages === 1 ? '' : 's'}.`,
      };
    },
  },
  /* Images */
  {
    id: 'convert',
    kind: 'image',
    category: 'images',
    label: 'Convert format',
    hint: 'To JPG, PNG or WebP · batch',
    Icon: Replace,
    multiple: true,
    Controls: ConvertControls,
    run: async (files, { options, onProgress }) => {
      const ext = extFor(options.format);
      const { outputs, failures } = await perFile(
        files,
        async (f) => [
          out(
            `${stem(f.name)}.${ext}`,
            await processImage(f, { ...sizeOpts(options), type: options.format, quality: options.quality }),
          ),
        ],
        onProgress,
      );
      return {
        outputs,
        failures,
        inputBytes: files.reduce((n, f) => n + f.size, 0),
        message: summary(`Converted to ${ext.toUpperCase()}:`, outputs.length, failures.length),
      };
    },
  },
  {
    id: 'resize',
    kind: 'image',
    category: 'images',
    label: 'Resize',
    hint: 'Width, height and fit · batch',
    Icon: Scaling,
    multiple: true,
    Controls: ResizeControls,
    run: async (files, { options, onProgress }) => {
      if (!Number(options.width) && !Number(options.height)) throw new Error('Enter a width or a height in pixels.');
      const { outputs, failures } = await perFile(
        files,
        async (f) => {
          const type = outType(f);
          return [
            out(`${stem(f.name)}-resized.${extFor(type)}`, await processImage(f, { ...sizeOpts(options), type, quality: 0.92 })),
          ];
        },
        onProgress,
      );
      return { outputs, failures, inputBytes: files.reduce((n, f) => n + f.size, 0), message: summary('Resized', outputs.length, failures.length) };
    },
  },
  {
    id: 'compress-image',
    kind: 'image',
    category: 'images',
    label: 'Compress',
    hint: 'Shrink as JPEG · batch',
    Icon: Gauge,
    multiple: true,
    Controls: QualityControl,
    run: async (files, { options, onProgress }) => {
      const { outputs, failures } = await perFile(
        files,
        async (f) => [
          out(`${stem(f.name)}-min.jpg`, await processImage(f, { type: 'image/jpeg', quality: options.quality, background: options.background })),
        ],
        onProgress,
      );
      return {
        outputs,
        failures,
        inputBytes: files.reduce((n, f) => n + f.size, 0),
        message: summary(`Compressed at ${Math.round(options.quality * 100)}%:`, outputs.length, failures.length),
      };
    },
  },
  {
    id: 'rotate',
    kind: 'image',
    category: 'images',
    label: 'Rotate',
    hint: 'Turn the image · batch',
    Icon: RotateCw,
    multiple: true,
    Controls: AngleControl,
    run: async (files, { options, onProgress }) => {
      const { outputs, failures } = await perFile(
        files,
        async (f) => {
          const type = outType(f);
          return [
            out(`${stem(f.name)}-rotated.${extFor(type)}`, await processImage(f, { angle: Number(options.angle), type, quality: 0.92 })),
          ];
        },
        onProgress,
      );
      return { outputs, failures, inputBytes: files.reduce((n, f) => n + f.size, 0), message: summary(`Rotated ${options.angle}°:`, outputs.length, failures.length) };
    },
  },
  {
    id: 'server-convert',
    kind: 'server',
    category: 'images',
    label: 'Convert to image (server)',
    hint: 'Office, RAW, PSD, HEIC, TIFF → JPG/PNG/WebP',
    Icon: Replace,
    multiple: true,
    Controls: ServerControls,
    run: async (files, { options, onProgress }) => {
      const ext = extFor(options.format);
      const { outputs, failures } = await perFile(
        files,
        async (f) => {
          const settings = { format: ext, quality: String(Math.round(options.quality * 100)), width: String(options.width || '') };
          const blob = await convertOnServer(f, settings).catch((e: Error) => { throw new Error(`${f.name}: ${e.message}`); });
          return [out(`${stem(f.name)}.${ext}`, blob)];
        },
        onProgress,
      );
      return {
        outputs,
        failures,
        inputBytes: files.reduce((n, f) => n + f.size, 0),
        message: summary(`Converted to ${ext.toUpperCase()}:`, outputs.length, failures.length),
      };
    },
  },
  {
    id: 'image-to-pdf',
    kind: 'image',
    category: 'images',
    label: 'Image to PDF',
    hint: 'One page per image',
    Icon: FileText,
    multiple: true,
    run: async (files) => {
      let pdf: jsPDF | null = null;
      for (const file of files) {
        const bitmap = await loadBitmap(file);
        const canvas = flatten(
          Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height }),
          '#ffffff',
        );
        canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
        const orientation = bitmap.width >= bitmap.height ? 'landscape' : 'portrait';
        const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
        if (!pdf) pdf = new jsPDF({ orientation, unit: 'px', format: [bitmap.width, bitmap.height] });
        else pdf.addPage([bitmap.width, bitmap.height], orientation);
        pdf.addImage(dataUrl, 'JPEG', 0, 0, bitmap.width, bitmap.height);
        bitmap.close();
      }
      if (!pdf) throw new Error('Add at least one image.');
      const name = files.length === 1 ? `${stem(files[0].name)}.pdf` : 'images.pdf';
      return { outputs: [out(name, pdf.output('blob'))], message: `Placed ${files.length} image${files.length === 1 ? '' : 's'} in a PDF.` };
    },
  },
  {
    id: 'ocr',
    kind: 'image',
    category: 'images',
    label: 'Extract text',
    hint: 'Read text (OCR)',
    Icon: ScanText,
    run: async (files, { onProgress }) => {
      const { createWorker } = await import('tesseract.js');
      const worker = await createWorker('eng', 1, {
        workerPath: ocrWorker,
        workerBlobURL: false,
        corePath: hasSimd() ? ocrCore : ocrCorePlain,
        langPath: `${import.meta.env.BASE_URL}ocr`, // see vite.config.ts
        logger: (m) => {
          if (m.status === 'recognizing text') onProgress?.(Math.round(m.progress * 100));
        },
      });
      const result = await worker.recognize(files[0]);
      await worker.terminate();
      const text = result.data.text.trim();
      return {
        outputs: text
          ? [out(`${stem(files[0].name)}.txt`, new Blob([text], { type: 'text/plain;charset=utf-8' }))]
          : [],
        text,
        message: text ? 'Text recognised.' : 'No readable text found.',
      };
    },
  },
];

const SERVER_EXT = /\.(doc|docm|dotx?|odt|rtf|txt|md|csv|xlsx?|xlsm|ods|pptx?|pptm|pps|ppsx|odp|key|pages|numbers|pub|wpd|xps|psd|psb|ai|eps|cr2|cr3|nef|arw|dng|orf|rw2|raf|raw|3fr|erf|mrw|pef|dcr|kdc|xcf|tga|pcx|ppm|dwg|dxf)$/;

export const detectKind = (file: File): FileKind | null => {
  const name = file.name.toLowerCase();
  if (file.type.startsWith('image/') || /\.(png|jpe?g|jfif|webp|gif|bmp|avif|heic|heif|svgz?|ico|tiff?)$/.test(name)) return 'image';
  if (SERVER_EXT.test(name)) return 'server';
  if (file.type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (name.endsWith('.docx') || file.type.includes('officedocument.wordprocessing')) return 'docx';
  return null;
};

/* ---- file info for the preview side ---- */

export const pdfPageCount = async (file: File): Promise<number> => {
  const doc = await pdfjsLib.getDocument({ isEvalSupported: false, data: await file.arrayBuffer() }).promise;
  const n = doc.numPages;
  void doc.destroy();
  return n;
};

/* Small page thumbnails, streamed back one by one. */
export const pdfThumbs = async (
  file: File,
  max: number,
  onThumb: (src: string, page: number) => void,
  isCancelled: () => boolean,
): Promise<void> => {
  const doc = await pdfjsLib.getDocument({ isEvalSupported: false, data: await file.arrayBuffer() }).promise;
  const last = Math.min(doc.numPages, max);
  for (let n = 1; n <= last; n += 1) {
    if (isCancelled()) break;
    const page = await doc.getPage(n);
    const canvas = await renderPageCanvas(page, n === 1 ? 1.2 : 0.45);
    onThumb(canvas.toDataURL('image/jpeg', 0.8), n);
  }
  void doc.destroy();
};

export const imageSize = async (file: File): Promise<{ width: number; height: number } | null> => {
  try {
    const bmp = await loadBitmap(file);
    const size = { width: bmp.width, height: bmp.height };
    bmp.close();
    return size;
  } catch {
    return null;
  }
};
