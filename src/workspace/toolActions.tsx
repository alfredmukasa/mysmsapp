import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { Combine, FileText, FileType, FileUp, Gauge, Minimize2, Replace, RotateCw, Scaling, ScanText, Scissors } from 'lucide-react';
import { convertOnServer } from '../api/client';
import { extFor, loadPages, newCanvas, outType, processImage } from './images';
// The heavy parts (reading and writing PDFs and Word files) are fetched when they are first used.
const core = () => import('./pdf/core');
const pdfjs = () => import('./pdf/pdfjs');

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
  /** Things worth knowing about the result. */
  notes?: string[];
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

const out = (name: string, blob: Blob): ToolOutput => ({ name, blob, url: URL.createObjectURL(blob) });
const stem = (name: string) => name.replace(/\.[^.]+$/, '');
const total = (files: File[]) => files.reduce((n, f) => n + f.size, 0);

/* Shared preview: extract plain text from a .docx. */
export const docxPreview = async (file: File): Promise<string> => {
  const { default: mammoth } = await import('mammoth');
  return (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value.trim();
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
    run: async (files, { onProgress }) => {
      const { mergePdfs, pdfBlob, SIGNED_NOTE } = await core();
      const { bytes, signed } = await mergePdfs(files, onProgress);
      return { outputs: [out('merged.pdf', pdfBlob(bytes))], message: `Merged ${files.length} files into one PDF.`, notes: signed ? [SIGNED_NOTE] : [] };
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
    run: async ([file], { options, onProgress }) => {
      const { openPdf, pageSet, splitPdf, pdfBlob } = await core();
      const pages = pageSet(options.pageRange, (await openPdf(file)).getPageCount());
      const parts = await splitPdf(file, pages.map((n) => [n]), onProgress);
      return { outputs: parts.map((bytes, i) => out(`page-${pages[i] + 1}.pdf`, pdfBlob(bytes))), message: `Created ${parts.length} PDF${parts.length === 1 ? '' : 's'}.` };
    },
  },
  {
    id: 'compress',
    kind: 'pdf',
    category: 'documents',
    label: 'Compress PDF',
    hint: 'Shrink the pictures inside',
    Icon: Minimize2,
    run: async ([file], { onProgress }) => {
      const [{ compressPdf }, { pdfBlob }] = await Promise.all([import('./pdf/compress'), core()]);
      const { bytes } = await compressPdf(file, { level: 'balanced' }, onProgress);
      if (!bytes) throw new Error('This PDF is already as small as it can go without harming it.');
      return { outputs: [out(`${stem(file.name)}-small.pdf`, pdfBlob(bytes))], message: 'Compressed.' };
    },
  },
  {
    id: 'to-text',
    kind: 'pdf',
    category: 'documents',
    label: 'PDF to text',
    hint: 'Extract as .txt',
    Icon: FileText,
    run: async ([file], { onProgress }) => {
      const { pdfToText } = await import('./pdf/toText');
      const { text, scanned } = await pdfToText(file, onProgress);
      if (!text) throw new Error('No words were found in this PDF.');
      return {
        outputs: [out(`${stem(file.name)}.txt`, new Blob([text], { type: 'text/plain;charset=utf-8' }))],
        text,
        message: 'Text extracted.',
        notes: scanned ? ['Some pages were scans, so check names and numbers against the original.'] : [],
      };
    },
  },
  {
    id: 'to-word',
    kind: 'pdf',
    category: 'documents',
    label: 'PDF to Word',
    hint: 'A .docx you can edit',
    Icon: FileType,
    run: async ([file], { onProgress }) => {
      const { pdfToWord } = await import('./pdf/pdfToWord');
      const { blob, notes } = await pdfToWord(file, onProgress);
      return { outputs: [out(`${stem(file.name)}.docx`, blob)], message: 'Saved as a Word document.', notes };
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
    run: async ([file], { onProgress }) => {
      const { wordToPdf } = await import('./pdf/wordToPdf');
      const { bytes, pages, notes } = await wordToPdf(file, onProgress);
      return { outputs: [out(`${stem(file.name)}.pdf`, new Blob([bytes], { type: 'application/pdf' }))], message: `Converted ${pages} page${pages === 1 ? '' : 's'}.`, notes };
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
      const { outputs, failures } = await perFile(files, async (f) => [out(`${stem(f.name)}.${ext}`, await processImage(f, { ...sizeOpts(options), type: options.format, quality: options.quality }))], onProgress);
      return { outputs, failures, inputBytes: total(files), message: summary(`Converted to ${ext.toUpperCase()}:`, outputs.length, failures.length) };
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
      const { outputs, failures } = await perFile(files, async (f) => { const type = outType(f); return [out(`${stem(f.name)}-resized.${extFor(type)}`, await processImage(f, { ...sizeOpts(options), type, quality: 0.92 }))]; }, onProgress);
      return { outputs, failures, inputBytes: total(files), message: summary('Resized', outputs.length, failures.length) };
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
      const { outputs, failures } = await perFile(files, async (f) => {
        const blob = await processImage(f, { type: 'image/jpeg', quality: options.quality, background: options.background });
        if (blob.size >= f.size) throw new Error(`${f.name}: already smaller than this quality would make it. Try a lower quality.`);
        return [out(`${stem(f.name)}-min.jpg`, blob)];
      }, onProgress);
      return { outputs, failures, inputBytes: total(files), message: summary(`Compressed at ${Math.round(options.quality * 100)}%:`, outputs.length, failures.length) };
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
      const { outputs, failures } = await perFile(files, async (f) => { const type = outType(f); return [out(`${stem(f.name)}-rotated.${extFor(type)}`, await processImage(f, { angle: Number(options.angle), type, quality: 0.92 }))]; }, onProgress);
      return { outputs, failures, inputBytes: total(files), message: summary(`Rotated ${options.angle}°:`, outputs.length, failures.length) };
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
    run: async (files, { onProgress }) => {
      const { picturesToPdf } = await import('./pdf/fromPictures');
      const { bytes, pages } = await picturesToPdf(files, { paper: 'picture', margin: 0 }, onProgress);
      const name = files.length === 1 ? `${stem(files[0].name)}.pdf` : 'images.pdf';
      return { outputs: [out(name, new Blob([bytes], { type: 'application/pdf' }))], message: `Made a PDF with ${pages} page${pages === 1 ? '' : 's'}.` };
    },
  },
  {
    id: 'ocr',
    kind: 'image',
    category: 'images',
    label: 'Extract text',
    hint: 'Read text (OCR)',
    Icon: ScanText,
    run: async ([file], { onProgress }) => {
      const { readWords } = await import('./ocr');
      const pages = await loadPages(file);
      const read = await readWords(pages.length, async (i) => { const { canvas, g } = newCanvas(pages[i].width, pages[i].height); g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); g.drawImage(pages[i], 0, 0); pages[i].close(); return canvas; }, onProgress);
      const text = read.join('\n\n').trim();
      if (!text) throw new Error('No words were found in this picture.');
      return { outputs: [out(`${stem(file.name)}.txt`, new Blob([text], { type: 'text/plain;charset=utf-8' }))], text, message: 'Text recognised.' };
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
  const doc = await (await pdfjs()).readPdf(file);
  const n = doc.numPages;
  void doc.destroy();
  return n;
};

export { imageSize } from './images';
