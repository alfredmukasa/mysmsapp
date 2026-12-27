/** Tools that take a PDF (or give one back). The heavy parts load only when a tool runs. */
import React from 'react';
import { kindOf } from './catalog';
import { Choice, Field, FileTool, NumberBox, Slider, TextBox, Tick, Colour, eachFile, many, size, stem, type Done, type Picked, type Spec } from './kit';
import type { Spot } from '../pdf/stamp';

const isPdf = (f: File) => kindOf(f) === 'pdf';
const core = () => import('../pdf/core');
const pageCount = async (f: File): Promise<Partial<Picked>> => { const doc = await (await import('../pdf/pdfjs')).readPdf(f); const pages = doc.numPages; void doc.destroy(); return { pages }; };
const PDF = { accept: '.pdf,application/pdf', takes: isPdf, want: 'PDF files', inspect: pageCount } as const;
const signedNote = async (files: File[]): Promise<string[]> => {
  const { openPdf, isSigned, SIGNED_NOTE } = await core();
  for (const f of files) if (await openPdf(f).then(isSigned, () => false)) return [SIGNED_NOTE];
  return [];
};

/* ---- join ---- */

const merge: Spec<object> = {
  ...PDF, id: 'merge-pdf', pick: 'Choose PDFs', multiple: true, min: 2, order: 'They are joined from top to bottom.', start: {},
  go: (files) => (files.length > 1 ? `Merge ${files.length} PDFs` : 'Merge'),
  run: async (files, _, onProgress) => {
    const { mergePdfs, pdfBlob, SIGNED_NOTE } = await core();
    const { bytes, pages, signed } = await mergePdfs(files, onProgress);
    return { outputs: [{ name: 'merged.pdf', blob: pdfBlob(bytes) }], message: `${files.length} files joined, ${many(pages, 'page')} in all.`, notes: signed ? [SIGNED_NOTE] : [] };
  },
};

/* ---- split ---- */

type Split = { how: 'each' | 'ranges' | 'every'; ranges: string; every: string };
const split: Spec<Split> = {
  ...PDF, id: 'split-pdf', pick: 'Choose a PDF', start: { how: 'each', ranges: '', every: '2' },
  Options: ({ o, set, files }) => (
    <>
      <Choice label="Make a new PDF from" value={o.how} onChange={(how) => set({ how })} options={[['each', 'Each page'], ['ranges', 'Page ranges'], ['every', 'Every few pages']]} />
      {o.how === 'ranges' && <Field label="Pages" hint={`A comma starts a new file.${files[0]?.pages ? ` This PDF has ${many(files[0].pages, 'page')}.` : ''}`}><TextBox value={o.ranges} onChange={(ranges) => set({ ranges })} placeholder="1-3, 4-6, 9" /></Field>}
      {o.how === 'every' && <Field label="Pages in each file"><NumberBox value={o.every} onChange={(every) => set({ every })} /></Field>}
    </>
  ),
  check: (o) => (o.how === 'ranges' && !o.ranges.trim() ? 'Type the pages you want.' : o.how === 'every' && !(Number(o.every) >= 1) ? 'Type how many pages.' : ''),
  go: () => 'Split',
  run: async ([file], o, onProgress) => {
    const { openPdf, pageParts, splitPdf, pdfBlob, isSigned, SIGNED_NOTE } = await core();
    const doc = await openPdf(file);
    const count = doc.getPageCount();
    const step = Math.floor(Number(o.every));
    const parts = o.how === 'ranges' ? pageParts(o.ranges, count)
      : Array.from({ length: o.how === 'each' ? count : Math.ceil(count / step) }, (_, i) => (o.how === 'each' ? [i] : Array.from({ length: Math.min(step, count - i * step) }, (_x, k) => i * step + k)));
    const files = await splitPdf(file, parts, onProgress);
    const name = (part: number[]) => { const [a, b] = [part[0] + 1, part[part.length - 1] + 1]; return `${stem(file.name)} - page${a === b ? '' : 's'} ${a}${a === b ? '' : `-${b}`}.pdf`; };
    return { outputs: files.map((bytes, i) => ({ name: name(parts[i]), blob: pdfBlob(bytes) })), message: `${many(files.length, 'PDF')} made.`, notes: isSigned(doc) ? [SIGNED_NOTE] : [] };
  },
};

/* ---- turn ---- */

type Rotate = { angle: '90' | '180' | '270'; some: 'all' | 'some'; pages: string };
const rotate: Spec<Rotate> = {
  ...PDF, id: 'rotate-pdf', pick: 'Choose a PDF', start: { angle: '90', some: 'all', pages: '' },
  Options: ({ o, set, files }) => (
    <>
      <Choice label="Turn" value={o.angle} onChange={(angle) => set({ angle })} options={[['90', 'Right'], ['180', 'Upside down'], ['270', 'Left']]} />
      <Choice label="Which pages" value={o.some} onChange={(some) => set({ some })} options={[['all', 'All pages'], ['some', 'Only some']]} />
      {o.some === 'some' && <Field label="Pages" hint={files[0]?.pages ? `This PDF has ${many(files[0].pages, 'page')}.` : undefined}><TextBox value={o.pages} onChange={(pages) => set({ pages })} placeholder="2, 5-7" /></Field>}
    </>
  ),
  check: (o) => (o.some === 'some' && !o.pages.trim() ? 'Type which pages to turn.' : ''),
  go: () => 'Rotate',
  run: async ([file], o) => {
    const { openPdf, pageSet, arrange, pdfBlob, isSigned, SIGNED_NOTE } = await core();
    const doc = await openPdf(file);
    const signed = isSigned(doc);
    const chosen = new Set(pageSet(o.some === 'some' ? o.pages : '', doc.getPageCount()));
    arrange(doc, doc.getPages().map((_, index) => ({ index, turn: chosen.has(index) ? Number(o.angle) : 0 })));
    return { outputs: [{ name: `${stem(file.name)}-rotated.pdf`, blob: pdfBlob(await doc.save()) }], message: `${many(chosen.size, 'page')} turned.`, notes: signed ? [SIGNED_NOTE] : [] };
  },
};

/* ---- shrink ---- */

type Shrink = { how: 'light' | 'balanced' | 'strong' | 'under'; mb: string };
const ABOUT = { light: 'Pictures stay sharp enough to print.', balanced: 'A good choice for email and for reading on a screen.', strong: 'The smallest file. Photos lose some detail.', under: 'For uploads with a limit. We use the best quality that fits.' };
const compress: Spec<Shrink> = {
  ...PDF, id: 'compress-pdf', pick: 'Choose PDFs', multiple: true, start: { how: 'balanced', mb: '5' },
  Options: ({ o, set }) => (
    <>
      <Choice label="How small" value={o.how} onChange={(how) => set({ how })} options={[['light', 'Light'], ['balanced', 'Balanced'], ['strong', 'Smallest'], ['under', 'Under a size']]} />
      {o.how === 'under' && <Field label="Largest size, in MB"><NumberBox value={o.mb} onChange={(mb) => set({ mb })} min={0.1} step="any" inputMode="decimal" /></Field>}
      <p className="tl-hint is-wide">{ABOUT[o.how]} Words stay real words, so you can still search and copy them.</p>
    </>
  ),
  check: (o) => (o.how === 'under' && !(Number(o.mb) > 0) ? 'Type a size in MB.' : ''),
  go: () => 'Compress',
  run: async (files, o, onProgress) => {
    const { compressPdf } = await import('../pdf/compress');
    const { pdfBlob } = await core();
    const target = o.how === 'under' ? Number(o.mb) * 1024 * 1024 : undefined;
    const notes: string[] = []; let before = 0;
    const { outputs, failures } = await eachFile(files, onProgress, async (file, p) => {
      const { bytes, reached } = await compressPdf(file, { level: o.how === 'under' ? 'light' : o.how, target }, p);
      const own = files.length > 1 ? `${file.name}: ` : '';
      if (!bytes) { notes.push(`${own}${reached && target ? `already under ${o.mb} MB, so nothing was changed.` : 'already as small as it can go without harming it.'}`); return []; }
      if (!reached) notes.push(`${own}${size(bytes.length)} is the smallest it can go and still be readable. To get under ${o.mb} MB, split it into parts.`);
      before += file.size;
      return [{ name: `${stem(file.name)}-small.pdf`, blob: pdfBlob(bytes) }];
    });
    const after = outputs.reduce((n, f) => n + f.blob.size, 0);
    return { outputs, failures, before, notes: [...notes.map((n) => n[0].toUpperCase() + n.slice(1)), ...await signedNote(outputs.length ? files : [])], message: outputs.length ? `${size(before)} is now ${size(after)}.` : 'Nothing to shrink.' };
  },
};

/* ---- numbers and marks ---- */

const SPOTS: Array<[Spot, string]> = [['bottom-center', 'Bottom, middle'], ['bottom-right', 'Bottom, right'], ['bottom-left', 'Bottom, left'], ['top-center', 'Top, middle'], ['top-right', 'Top, right'], ['top-left', 'Top, left']];
const Place = ({ spot, set }: { spot: Spot; set: (spot: Spot) => void }) => (
  <Field label="Where" line><select className="form-select" value={spot} onChange={(e) => set(e.target.value as Spot)}>{SPOTS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field>
);
const TextSize = ({ value, set }: { value: string; set: (v: string) => void }) => (
  <Field label="Text size" line><select className="form-select" value={value} onChange={(e) => set(e.target.value)}>{[8, 9, 10, 11, 12, 14, 18].map((n) => <option key={n} value={n}>{n}</option>)}</select></Field>
);

type Numbers = { look: 'n' | 'page' | 'of' | 'pageof'; spot: Spot; size: string; from: string; skip: boolean };
const LOOKS: Record<Numbers['look'], (n: number, last: number) => string> = { n: (n) => `${n}`, page: (n) => `Page ${n}`, of: (n, last) => `${n} of ${last}`, pageof: (n, last) => `Page ${n} of ${last}` };
const numbers: Spec<Numbers> = {
  ...PDF, id: 'number-pdf', pick: 'Choose PDFs', multiple: true, start: { look: 'n', spot: 'bottom-center', size: '10', from: '1', skip: false },
  Options: ({ o, set }) => (
    <>
      <Field label="Looks like" line><select className="form-select" value={o.look} onChange={(e) => set({ look: e.target.value as Numbers['look'] })}>{Object.entries(LOOKS).map(([v, f]) => <option key={v} value={v}>{f(1, 9)}</option>)}</select></Field>
      <Place spot={o.spot} set={(spot) => set({ spot })} />
      <TextSize value={o.size} set={(v) => set({ size: v })} />
      <Field label="Start at" line><NumberBox className="form-control tl-short" value={o.from} onChange={(from) => set({ from })} min={0} /></Field>
      <Tick label="Leave the first page without a number" on={o.skip} onChange={(skip) => set({ skip })} />
    </>
  ),
  check: (o) => (/^\d{1,7}$/.test(o.from) ? '' : 'Type the number to start at.'),
  go: () => 'Add numbers',
  run: async (files, o, onProgress) => {
    const [{ openPdf, pdfBlob }, { stampPages }] = await Promise.all([core(), import('../pdf/stamp')]);
    const from = Number(o.from); const first = o.skip ? 1 : 0;
    const notes = await signedNote(files);
    const { outputs, failures } = await eachFile(files, onProgress, async (file) => {
      const doc = await openPdf(file);
      await stampPages(doc, (i, count) => (i < first ? '' : LOOKS[o.look](from + i - first, from + count - first - 1)), { spot: o.spot, size: Number(o.size) });
      return [{ name: `${stem(file.name)}-numbered.pdf`, blob: pdfBlob(await doc.save()) }];
    });
    return { outputs, failures, notes, message: outputs.length === 1 ? 'Page numbers added.' : `Page numbers added to ${outputs.length} files.` };
  },
};

type Bates = { prefix: string; from: string; digits: string; spot: Spot; size: string };
const label = (o: Bates, n: number) => `${o.prefix}${String(n).padStart(Number(o.digits), '0')}`;
/** A cell that starts with = + - or @ would run as a formula in Excel. */
const cell = (v: string | number) => { const s = String(v); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
const bates: Spec<Bates> = {
  ...PDF, id: 'bates-numbers', pick: 'Choose PDFs', multiple: true, order: 'They are numbered from top to bottom.', start: { prefix: '', from: '1', digits: '6', spot: 'bottom-right', size: '10' },
  Options: ({ o, set, files }) => {
    const pages = files.reduce((n, f) => n + (f.pages ?? 0), 0);
    return (
      <>
        <Field label="Letters in front" hint="Often the name of the case or office."><TextBox value={o.prefix} maxLength={30} onChange={(prefix) => set({ prefix })} placeholder="SMITH-" /></Field>
        <Field label="Start at" wide={false}><NumberBox value={o.from} onChange={(from) => set({ from })} min={0} /></Field>
        <Field label="Digits" wide={false}><select className="form-select tl-full" value={o.digits} onChange={(e) => set({ digits: e.target.value })}>{[4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{n}</option>)}</select></Field>
        <Place spot={o.spot} set={(spot) => set({ spot })} />
        <TextSize value={o.size} set={(v) => set({ size: v })} />
        {pages > 0 && !checkBates(o) && <p className="tl-hint is-wide">From <b>{label(o, Number(o.from))}</b> to <b>{label(o, Number(o.from) + pages - 1)}</b></p>}
      </>
    );
  },
  check: (o) => checkBates(o),
  go: () => 'Add numbers',
  run: async (files, o, onProgress) => {
    const [{ openPdf, pdfBlob }, { stampPages }] = await Promise.all([core(), import('../pdf/stamp')]);
    let next = Number(o.from);
    const outputs: Done['outputs'] = []; const rows = [['File', 'First number', 'Last number', 'Pages']];
    const notes = await signedNote(files);
    // One bad file would shift every number after it, so stop instead of skipping it.
    for (const [i, file] of files.entries()) {
      const doc = await openPdf(file).catch((e: Error) => { throw new Error(`${file.name}: ${e.message}`); });
      const first = next; const count = doc.getPageCount();
      await stampPages(doc, (k) => label(o, first + k), { spot: o.spot, size: Number(o.size) });
      next += count;
      const [a, b] = [label(o, first), label(o, next - 1)];
      outputs.push({ name: `${a}${count > 1 ? ` to ${b}` : ''} ${stem(file.name)}.pdf`, blob: pdfBlob(await doc.save()) });
      rows.push([file.name, a, b, String(count)]);
      onProgress(((i + 1) / files.length) * 100);
    }
    if (files.length > 1) outputs.push({ name: 'index.csv', blob: new Blob([`\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' }) });
    return { outputs, notes: [...(files.length > 1 ? ['index.csv lists which numbers are in which file. It opens in Excel.'] : []), ...notes], message: `Numbered ${label(o, Number(o.from))} to ${label(o, next - 1)}.` };
  },
};
function checkBates(o: Bates) {
  if (!/^[A-Za-z0-9 ._-]*$/.test(o.prefix)) return 'Use only letters, numbers, spaces and - _ . in front.';
  return /^\d{1,8}$/.test(o.from) ? '' : 'Type the number to start at.';
}

type Mark = { words: string; colour: string; opacity: number; slant: 'slant' | 'flat' };
const watermark: Spec<Mark> = {
  ...PDF, id: 'watermark-pdf', pick: 'Choose PDFs', multiple: true, start: { words: 'CONFIDENTIAL', colour: '#c0392b', opacity: 0.18, slant: 'slant' },
  Options: ({ o, set }) => (
    <>
      <Field label="Words"><TextBox value={o.words} maxLength={60} onChange={(words) => set({ words })} /></Field>
      <div className="tl-quick is-wide">{['DRAFT', 'CONFIDENTIAL', 'COPY', 'PAID'].map((w) => <button key={w} type="button" onClick={() => set({ words: w })}>{w}</button>)}</div>
      <Choice label="Direction" value={o.slant} onChange={(slant) => set({ slant })} options={[['slant', 'Corner to corner'], ['flat', 'Straight across']]} />
      <Slider label="Strength" value={o.opacity} min={0.05} max={0.8} step={0.01} onChange={(opacity) => set({ opacity })} show={`${Math.round(o.opacity * 100)}%`} />
      <Colour label="Colour" value={o.colour} onChange={(colour) => set({ colour })} />
    </>
  ),
  check: (o) => (o.words.trim() ? '' : 'Type the words to show.'),
  go: () => 'Add watermark',
  run: async (files, o, onProgress) => {
    const [{ openPdf, pdfBlob }, stamp] = await Promise.all([core(), import('../pdf/stamp')]);
    const notes = await signedNote(files);
    const { outputs, failures } = await eachFile(files, onProgress, async (file) => {
      const doc = await openPdf(file);
      await stamp.watermark(doc, o.words.trim(), { opacity: o.opacity, slant: o.slant === 'slant', colour: o.colour });
      return [{ name: `${stem(file.name)}-marked.pdf`, blob: pdfBlob(await doc.save()) }];
    });
    return { outputs, failures, notes, message: outputs.length === 1 ? 'Watermark added to every page.' : `Watermark added to ${outputs.length} files.` };
  },
};

/* ---- words out, Word in and out ---- */

const toText: Spec<object> = {
  ...PDF, id: 'pdf-to-text', pick: 'Choose PDFs', multiple: true, start: {},
  go: () => 'Get the text',
  run: async (files, _, onProgress) => {
    const { pdfToText } = await import('../pdf/toText');
    const texts: string[] = []; let scanned = 0;
    const { outputs, failures } = await eachFile(files, onProgress, async (file, p) => {
      const r = await pdfToText(file, p);
      if (!r.text) throw new Error('No words were found in this PDF.');
      texts.push(r.text); scanned += r.scanned;
      return [{ name: `${stem(file.name)}.txt`, blob: new Blob([r.text], { type: 'text/plain;charset=utf-8' }) }];
    });
    return { outputs, failures, text: texts.length === 1 ? texts[0] : undefined, message: 'Text ready.', notes: scanned ? [`${many(scanned, 'page')} ${scanned === 1 ? 'was a scan' : 'were scans'}, so the words were read from the picture. Check names and numbers against the original. English works best.`] : [] };
  },
};

const toWord: Spec<object> = {
  ...PDF, id: 'pdf-to-word', pick: 'Choose PDFs', multiple: true, start: {},
  go: () => 'Convert to Word',
  run: async (files, _, onProgress) => {
    const { pdfToWord } = await import('../pdf/pdfToWord');
    const notes = new Set<string>();
    const { outputs, failures } = await eachFile(files, onProgress, async (file, p) => { const r = await pdfToWord(file, p); r.notes.forEach((n) => notes.add(n)); return [{ name: `${stem(file.name)}.docx`, blob: r.blob }]; });
    return { outputs, failures, notes: [...notes], message: outputs.length === 1 ? 'Your Word document is ready to edit.' : `${outputs.length} Word documents are ready.` };
  },
};

type WordOut = { how: 'here' | 'exact' };
const fromWord: Spec<WordOut> = {
  id: 'word-to-pdf', accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document', takes: (f) => kindOf(f) === 'word', want: 'Word files that end in .docx. For an older .doc file, use the Convert page',
  pick: 'Choose Word files', multiple: true, start: { how: 'here' },
  Options: ({ o, set }) => (
    <>
      <Choice label="How" value={o.how} onChange={(how) => set({ how })} options={[['here', 'On your device'], ['exact', 'Exact copy']]} />
      <p className="tl-hint is-wide">{o.how === 'here' ? 'Private and free. The file is not sent anywhere. Best for letters, contracts and reports.' : 'Sent to our converter, which handles every language and unusual layouts. It uses your free try or your plan.'}</p>
    </>
  ),
  go: () => 'Convert to PDF',
  run: async (files, o, onProgress) => {
    const notes = new Set<string>();
    const { outputs, failures } = await eachFile(files, onProgress, async (file, p) => {
      const name = `${stem(file.name)}.pdf`;
      if (o.how === 'exact') { const { convertOnServer } = await import('../../api/client'); p(30); return [{ name, blob: await convertOnServer(file, { format: 'pdf', quality: '90' }) }]; }
      const { wordToPdf } = await import('../pdf/wordToPdf');
      const r = await wordToPdf(file, p);
      r.notes.forEach((n) => notes.add(n));
      return [{ name, blob: new Blob([r.bytes], { type: 'application/pdf' }) }];
    });
    return { outputs, failures, notes: [...notes], message: outputs.length === 1 ? 'Your PDF is ready.' : `${outputs.length} PDFs are ready.` };
  },
};

export const MergePdf = () => <FileTool spec={merge} />;
export const SplitPdf = () => <FileTool spec={split} />;
export const RotatePdf = () => <FileTool spec={rotate} />;
export const CompressPdf = () => <FileTool spec={compress} />;
export const NumberPdf = () => <FileTool spec={numbers} />;
export const BatesPdf = () => <FileTool spec={bates} />;
export const WatermarkPdf = () => <FileTool spec={watermark} />;
export const PdfToText = () => <FileTool spec={toText} />;
export const PdfToWord = () => <FileTool spec={toWord} />;
export const WordToPdf = () => <FileTool spec={fromWord} />;
