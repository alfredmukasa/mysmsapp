import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { Combine, FileText, FileType, FileUp, Gauge, Mail as MailIcon, Minimize2, Replace, Scaling, ScanText, Scissors, Table2 } from 'lucide-react';
import { convertOnServer } from '../api/client';
import { changesIn, editJob, editPlan, editProblem, isStretched, startEdit, type Edit } from './edit';
import { Choice, Colour, Field, NumberBox, Slider, TextBox } from './fields';
import { CsvControls, MailControls, PaperSize, SheetControls, TablesControls, TakeControls } from './office/controls';
import { extFor, fitUnder, loadBitmap, loadPages, newCanvas, outType, processImage, type Fit } from './images';
import type { Sheet } from './office/book';
import type { Lines } from './office/bookToPdf';
import type { Take } from './office/docxToBook';
import type { Attached } from './office/mailTo';
import type { Sheets } from './office/pdfToBook';
import { usualPaper, type PaperName } from './paperSize';
import type { PaperChoice } from './pdf/fromPictures';
// The heavy parts (reading and writing PDFs and Word files) are fetched when they are first used.
const core = () => import('./pdf/core');
const pdfjs = () => import('./pdf/pdfjs');

export type FileKind = 'pdf' | 'docx' | 'sheet' | 'mail' | 'image' | 'server';
export type CategoryId = 'documents' | 'images';

export type ToolOptions = Edit & {
  format: 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf';
  pageRange: string;
  quality: number;
  background: string;
  /** Compress a picture to a quality, or until it is under a size. */
  by: 'quality' | 'under';
  under: string;
  /** The pages of a PDF made from pictures. */
  page: PaperChoice;
  edge: '0' | '24' | '48';
  /** The paper for spreadsheets and emails. */
  paper: PaperName;
  /** Thin lines between cells, for sheets that have none of their own. */
  lines: Lines;
  /** What stands between the columns of a CSV, and how its numbers are written. */
  mark: ',' | ';' | '\t';
  numbers: 'shown' | 'full';
  /** What of a Word file goes into Excel. */
  take: Take;
  /** Tables of a PDF each on a sheet, or all on one. */
  sheets: Sheets;
  attached: Attached;
};

export const defaultOptions: ToolOptions = {
  ...startEdit,
  format: 'image/jpeg',
  pageRange: '',
  quality: 0.85,
  background: '#ffffff',
  by: 'quality',
  under: '200',
  page: 'picture',
  edge: '0',
  paper: usualPaper(),
  lines: 'light',
  mark: ',',
  numbers: 'shown',
  take: 'tables',
  sheets: 'each',
  attached: 'beside',
};

export type ToolOutput = { name: string; blob: Blob; url: string };
export type ToolResult = {
  outputs: ToolOutput[];
  text?: string;
  /** The tables that were found, so they can be checked. */
  tables?: Sheet[];
  message: string;
  failures?: string[];
  /** Things worth knowing about the result. */
  notes?: string[];
  /** What was done, when the name of the service does not say it all. */
  did?: string;
  inputBytes?: number;
};

export type RunContext = {
  options: ToolOptions;
  onProgress?: (pct: number) => void;
};

export type ControlProps = {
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
  /** What someone still has to choose before it can run, or nothing. */
  problem?: (options: ToolOptions) => string;
  /** Heavy work of one kind takes turns: reading words, the server, and laying out Word pages. */
  lane?: 'read' | 'server' | 'word';
};

/* ---- helpers ---- */

const out = (name: string, blob: Blob): ToolOutput => ({ name, blob, url: URL.createObjectURL(blob) });
const stem = (name: string) => name.replace(/\.[^.]+$/, '');
const counted = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
const pdfOf = (bytes: Uint8Array) => new Blob([bytes as BlobPart], { type: 'application/pdf' });
const textFile = (file: File, text: string) => out(`${stem(file.name)}.txt`, new Blob([text], { type: 'text/plain;charset=utf-8' }));
const total = (files: File[]) => files.reduce((n, f) => n + f.size, 0);

/* Shared preview: extract plain text from a .docx. */
export const docxPreview = async (file: File): Promise<string> => {
  const { default: mammoth } = await import('mammoth');
  return (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value.trim();
};

/* ---- option controls ---- */

const PageControl: React.FC<ControlProps> = ({ options, set }) => (
  <Field label="Pages (empty for all)"><TextBox value={options.pageRange} placeholder="1-3, 5" onChange={(pageRange) => set({ pageRange })} /></Field>
);

const QualityControl: React.FC<ControlProps> = ({ options, set }) => (
  <Slider label="Quality" value={options.quality} min={0.1} max={1} step={0.05} onChange={(quality) => set({ quality })} show={`${Math.round(options.quality * 100)}%`} />
);

const FITS: Array<[Fit, string]> = [['max', 'Fit inside'], ['crop', 'Trim edges'], ['scale', 'Stretch']];
const ConvertControls: React.FC<ControlProps> = (props) => {
  const { options: o, set } = props;
  return (
    <>
      {o.format !== 'image/png' && <QualityControl {...props} />}
      <Field label="Width" wide={false}><NumberBox value={o.width} placeholder="same" onChange={(width) => set({ width })} /></Field>
      <Field label="Height" wide={false}><NumberBox value={o.height} placeholder="same" onChange={(height) => set({ height })} /></Field>
      {/* How to fit the picture only matters once both sides are given. */}
      {Number(o.width) > 0 && Number(o.height) > 0 && <Choice label="If the shape is different" value={o.fit} onChange={(fit) => set({ fit })} options={FITS} />}
      {o.format === 'image/jpeg' && <Colour label="Colour behind see-through areas" value={o.background} onChange={(background) => set({ background })} />}
    </>
  );
};

const LIMITS = [['100', '100 KB'], ['200', '200 KB'], ['500', '500 KB'], ['1024', '1 MB']];
const CompressControls: React.FC<ControlProps> = (props) => {
  const { options: o, set } = props;
  return (
    <>
      <Choice label="How small" value={o.by} onChange={(by) => set({ by })} options={[['quality', 'By quality'], ['under', 'Under a size']]} />
      {o.by === 'quality' ? (
        <>
          <QualityControl {...props} />
          <Choice label="Save as" value={o.format} onChange={(format) => set({ format })} options={[['image/jpeg', 'JPG'], ['image/webp', 'WebP']]} />
        </>
      ) : (
        <>
          <Field label="Largest size, in KB" hint="Handy for forms that refuse large photos."><NumberBox value={o.under} onChange={(under) => set({ under })} /></Field>
          <div className="tl-quick is-wide">{LIMITS.map(([v, label]) => <button key={v} type="button" onClick={() => set({ under: v })}>{label}</button>)}</div>
        </>
      )}
    </>
  );
};

const PaperControls: React.FC<ControlProps> = ({ options: o, set }) => (
  <>
    <Choice label="Page size" value={o.page} onChange={(page) => set({ page })} options={[['picture', 'Same as picture'], ['a4', 'A4'], ['letter', 'Letter']]} />
    <Choice label="White edge" value={o.edge} onChange={(edge) => set({ edge })} options={[['0', 'None'], ['24', 'Small'], ['48', 'Wide']]} />
  </>
);

const ServerControls: React.FC<ControlProps> = (props) => (
  <>
    {(props.options.format === 'image/jpeg' || props.options.format === 'image/webp') && <QualityControl {...props} />}
    {props.options.format !== 'application/pdf' && <Field label="Width"><NumberBox value={props.options.width} placeholder="same" onChange={(width) => props.set({ width })} /></Field>}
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

const kb = (bytes: number) => `${Math.round(bytes / 1024).toLocaleString('en')} KB`;
const DID = { resize: 'Resized', crop: 'Cropped', rotate: 'Rotated' } as const;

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
    lane: 'read', // a scan is read like a picture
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
    lane: 'word',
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
  {
    id: 'word-to-excel',
    kind: 'docx',
    category: 'documents',
    label: 'Word to Excel',
    hint: 'Its tables as sheets',
    Icon: Table2,
    Controls: TakeControls,
    run: async ([file], { options }) => {
      const [{ docxToBook }, { writeXlsx }] = await Promise.all([import('./office/docxToBook'), import('./office/writeXlsx')]);
      const book = await docxToBook(file, options.take);
      const { blob, notes } = await writeXlsx(book.sheets);
      return { outputs: [out(`${stem(file.name)}.xlsx`, blob)], tables: book.sheets, message: `Saved ${counted(book.sheets.length, 'sheet')}.`, notes: [...book.notes, ...notes] };
    },
  },
  {
    id: 'word-to-text',
    kind: 'docx',
    category: 'documents',
    label: 'Word to text',
    hint: 'Extract as .txt',
    Icon: FileText,
    run: async ([file]) => {
      const text = await docxPreview(file).catch(() => { throw new Error('This Word file can’t be opened. It may be damaged or locked with a password.'); });
      if (!text) throw new Error('No words were found in this Word file.');
      return { outputs: [textFile(file, text)], text, message: 'Text extracted.' };
    },
  },
  {
    id: 'pdf-to-excel',
    kind: 'pdf',
    category: 'documents',
    label: 'PDF to Excel',
    hint: 'Its tables as sheets',
    Icon: Table2,
    Controls: TablesControls,
    run: async ([file], { options, onProgress }) => {
      const [{ pdfToBook }, { writeXlsx }] = await Promise.all([import('./office/pdfToBook'), import('./office/writeXlsx')]);
      const book = await pdfToBook(file, options.sheets, onProgress);
      const { blob, notes } = await writeXlsx(book.sheets);
      return { outputs: [out(`${stem(file.name)}.xlsx`, blob)], tables: book.sheets, message: `Found ${counted(book.tables, 'table')}.`, notes: [...book.notes, ...notes] };
    },
  },
  /* Documents · Excel and CSV */
  {
    id: 'sheet-to-pdf',
    lane: 'word',
    kind: 'sheet',
    category: 'documents',
    label: 'Excel to PDF',
    hint: 'Fitted to the page',
    Icon: FileUp,
    Controls: SheetControls,
    run: async ([file], { options, onProgress }) => {
      const [{ readBook }, { bookToPdf }] = await Promise.all([import('./office/readBook'), import('./office/bookToPdf')]);
      const { bytes, pages, notes } = await bookToPdf(await readBook(file), { paper: options.paper, lines: options.lines, title: stem(file.name) }, onProgress);
      return { outputs: [out(`${stem(file.name)}.pdf`, pdfOf(bytes))], message: `Converted ${counted(pages, 'page')}.`, notes };
    },
  },
  {
    id: 'sheet-to-word',
    kind: 'sheet',
    category: 'documents',
    label: 'Excel to Word',
    hint: 'Tables you can edit',
    Icon: FileType,
    Controls: PaperSize,
    run: async ([file], { options }) => {
      const [{ readBook }, { bookToWord }] = await Promise.all([import('./office/readBook'), import('./office/bookToWord')]);
      const { blob, notes } = await bookToWord(await readBook(file), { paper: options.paper, title: stem(file.name) });
      return { outputs: [out(`${stem(file.name)}.docx`, blob)], message: 'Saved as a Word document.', notes };
    },
  },
  {
    id: 'sheet-to-excel',
    kind: 'sheet',
    category: 'documents',
    label: 'CSV to Excel',
    hint: 'A real .xlsx',
    Icon: Table2,
    run: async ([file]) => {
      const [{ readBook }, { writeXlsx }] = await Promise.all([import('./office/readBook'), import('./office/writeXlsx')]);
      const book = await readBook(file);
      const { blob, notes } = await writeXlsx(book.sheets);
      return { outputs: [out(`${stem(file.name)}.xlsx`, blob)], message: 'Saved as an Excel file.', notes: [...book.notes, ...notes] };
    },
  },
  {
    id: 'sheet-to-csv',
    kind: 'sheet',
    category: 'documents',
    label: 'Excel to CSV',
    hint: 'One file for each sheet',
    Icon: Table2,
    Controls: CsvControls,
    run: async ([file], { options }) => {
      const [{ readBook }, { writeCsv, startsLikeFormula }, { sheetNames }] = await Promise.all([import('./office/readBook'), import('./office/csv'), import('./office/book')]);
      const { sheets, notes } = await readBook(file);
      const names = sheetNames(sheets.map((s) => s.name.replace(/["<>|]/g, ' ')));
      return {
        outputs: sheets.map((s, i) => out(sheets.length > 1 ? `${stem(file.name)}-${names[i]}.csv` : `${stem(file.name)}.csv`, writeCsv(s, { mark: options.mark, full: options.numbers === 'full' }))),
        message: `Saved ${counted(sheets.length, 'CSV file')}.`,
        notes: [...notes, ...(sheets.some(startsLikeFormula) ? ['Some cells start with =, +, - or @. Excel may read them as formulas when it opens the CSV.'] : [])],
      };
    },
  },
  /* Documents · email */
  {
    id: 'mail-to-pdf',
    lane: 'word',
    kind: 'mail',
    category: 'documents',
    label: 'Email to PDF',
    hint: 'With sender, date and attachments',
    Icon: MailIcon,
    Controls: MailControls,
    run: async ([file], { options, onProgress }) => {
      const [{ readMail }, { mailToPdf }] = await Promise.all([import('./office/readMail'), import('./office/mailTo')]);
      const { bytes, pages, files, notes } = await mailToPdf(await readMail(file), { paper: options.paper, attached: options.attached, title: stem(file.name) }, onProgress);
      return { outputs: [out(`${stem(file.name)}.pdf`, pdfOf(bytes)), ...files.map((f) => out(f.name, f))], message: `Converted ${counted(pages, 'page')}.`, notes };
    },
  },
  {
    id: 'mail-to-word',
    lane: 'word',
    kind: 'mail',
    category: 'documents',
    label: 'Email to Word',
    hint: 'A .docx you can edit',
    Icon: MailIcon,
    Controls: PaperSize,
    run: async ([file], { options }) => {
      const [{ readMail }, { mailToWord }] = await Promise.all([import('./office/readMail'), import('./office/mailTo')]);
      const { blob, files, notes } = await mailToWord(await readMail(file), { paper: options.paper, title: stem(file.name) });
      return { outputs: [out(`${stem(file.name)}.docx`, blob), ...files.map((f) => out(f.name, f))], message: 'Saved as a Word document.', notes };
    },
  },
  {
    id: 'mail-to-text',
    kind: 'mail',
    category: 'documents',
    label: 'Email to text',
    hint: 'Extract as .txt',
    Icon: FileText,
    run: async ([file]) => {
      const [{ readMail }, { mailToText }] = await Promise.all([import('./office/readMail'), import('./office/mailTo')]);
      const { text, files, notes } = await mailToText(await readMail(file));
      return { outputs: [textFile(file, text), ...files.map((f) => out(f.name, f))], text, message: 'Text extracted.', notes };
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
    id: 'edit',
    problem: editProblem,
    kind: 'image',
    category: 'images',
    label: 'Resize, crop and rotate',
    hint: 'All in one go · batch',
    Icon: Scaling,
    multiple: true,
    run: async (files, { options: o, onProgress }) => {
      const changed = changesIn(o);
      const did = changed.length === 1 ? DID[changed[0]] : 'Edited';
      const limit = Number(o.limit) * 1024;
      const notes: string[] = [];
      const { outputs, failures } = await perFile(files, async (f) => {
        const own = o.as === 'same' ? outType(f) : o.as;
        // A PNG cannot give up quality to fit under a size, so it becomes a JPG unless someone asked for PNG.
        const type = limit && o.as === 'same' && own === 'image/png' ? 'image/jpeg' : own;
        const blob = await processImage(f, (w, h) => {
          if (isStretched(editPlan(o, w, h))) notes.push('The new size is larger than the original, so it may look soft.');
          return { ...editJob(o, w, h), type, quality: o.quality, background: o.background };
        });
        if (limit && blob.size > limit) notes.push(`${kb(blob.size)} is the smallest it can be at this size. ${type === 'image/png' ? 'Save it as a JPG, or make' : 'Make'} it fewer pixels to go lower.`);
        return [out(`${stem(f.name)}-${did.toLowerCase()}.${extFor(type)}`, blob)];
      }, onProgress);
      return { outputs, failures, notes, did, inputBytes: total(files), message: summary(did, outputs.length, failures.length) };
    },
  },
  {
    id: 'compress-image',
    problem: (o) => (o.by === 'under' && !(Number(o.under) >= 1) ? 'Type the largest size in KB first.' : ''),
    kind: 'image',
    category: 'images',
    label: 'Compress',
    hint: 'By quality, or under a size · batch',
    Icon: Gauge,
    multiple: true,
    Controls: CompressControls,
    run: async (files, { options: o, onProgress }) => {
      const limit = Number(o.under) * 1024;
      const notes: string[] = [];
      const { outputs, failures } = await perFile(files, async (f) => {
        if (o.by === 'under') {
          if (f.size <= limit) { notes.push(`Already under ${o.under} KB, so it was left as it is.`); return [out(f.name, f)]; }
          const [made, before] = [await fitUnder(f, limit, { background: o.background }), await loadBitmap(f)];
          if (!made.reached) notes.push(`${kb(made.blob.size)} is the smallest it can go.`);
          else if (made.width < before.width) notes.push(`Now ${made.width} × ${made.height} pixels, because it could not fit at full size.`);
          before.close();
          return [out(`${stem(f.name)}-min.jpg`, made.blob)];
        }
        const blob = await processImage(f, { type: o.format, quality: o.quality, background: o.background });
        if (blob.size >= f.size) throw new Error(`${f.name}: already smaller than this quality would make it. Try a lower quality.`);
        return [out(`${stem(f.name)}-min.${extFor(o.format)}`, blob)];
      }, onProgress);
      return { outputs, failures, notes, inputBytes: total(files), message: summary('Compressed', outputs.length, failures.length) };
    },
  },
  {
    id: 'server-convert',
    lane: 'server',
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
    Controls: PaperControls,
    run: async (files, { options, onProgress }) => {
      const { picturesToPdf } = await import('./pdf/fromPictures');
      const { bytes, pages } = await picturesToPdf(files, { paper: options.page, margin: Number(options.edge) }, onProgress);
      const name = files.length === 1 ? `${stem(files[0].name)}.pdf` : 'images.pdf';
      return { outputs: [out(name, new Blob([bytes], { type: 'application/pdf' }))], message: `Made a PDF with ${pages} page${pages === 1 ? '' : 's'}.` };
    },
  },
  {
    id: 'ocr',
    lane: 'read',
    kind: 'image',
    category: 'images',
    label: 'Extract text',
    hint: 'Read text (OCR)',
    Icon: ScanText,
    run: async ([file], { onProgress }) => {
      const { readWords } = await import('./ocr');
      const pages = await loadPages(file);
      const read = await readWords(pages.length, async (i) => {
        const page = pages[i];
        // Small letters are read better when the picture is a little larger.
        const grow = Math.min(3, Math.max(1, 1600 / Math.max(page.width, page.height)));
        const { canvas, g } = newCanvas(page.width * grow, page.height * grow);
        g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); g.drawImage(page, 0, 0, canvas.width, canvas.height);
        page.close();
        return canvas;
      }, onProgress);
      const text = read.join('\n\n').trim();
      if (!text) throw new Error('No words were found in this picture.');
      return { outputs: [out(`${stem(file.name)}.txt`, new Blob([text], { type: 'text/plain;charset=utf-8' }))], text, message: 'Text recognised.', notes: ['Check names and numbers against the picture. English works best.'] };
    },
  },
];

const SERVER_EXT = /\.(doc|docm|dotx?|odt|rtf|txt|md|xls|xlsb|ods|pptx?|pptm|pps|ppsx|odp|key|pages|numbers|pub|wpd|xps|psd|psb|ai|eps|cr2|cr3|nef|arw|dng|orf|rw2|raf|raw|3fr|erf|mrw|pef|dcr|kdc|xcf|tga|pcx|ppm|dwg|dxf)$/;

export const detectKind = (file: File): FileKind | null => {
  const name = file.name.toLowerCase();
  if (file.type.startsWith('image/') || /\.(png|jpe?g|jfif|webp|gif|bmp|avif|heic|heif|svgz?|ico|tiff?)$/.test(name)) return 'image';
  if (/\.(xlsx|xlsm|xltx|csv|tsv)$/.test(name)) return 'sheet';
  if (/\.(eml|msg)$/.test(name)) return 'mail';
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
