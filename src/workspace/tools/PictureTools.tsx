/** Tools for photos and other pictures. Everything here runs on the person's own device. */
import React from 'react';
import { PRINT_SIZES, SCREEN_SIZES, extFor, fitUnder, loadBitmap, loadPages, newCanvas, outType, plan, processImage, type Fit, type ImageJob } from '../images';
import { kindOf } from './catalog';
import { Choice, Colour, Field, FileTool, NumberBox, Slider, eachFile, many, size, stem, type Picked, type Spec } from './kit';
import type { PaperChoice } from '../pdf/fromPictures';

export const PICTURES = {
  accept: 'image/*,.heic,.heif,.tif,.tiff',
  takes: (f: File) => kindOf(f) === 'picture',
  want: 'pictures such as JPG, PNG, WebP, HEIC and TIFF',
  inspect: async (f: File): Promise<Partial<Picked>> => { const b = await loadBitmap(f); const dims = { width: b.width, height: b.height }; b.close(); return { dims }; },
} as const;

type SaveAs = 'same' | 'image/jpeg' | 'image/png' | 'image/webp';
const typeFor = (as: SaveAs, file: File) => (as === 'same' ? outType(file) : as);
const SaveAsField = ({ value, set }: { value: SaveAs; set: (v: SaveAs) => void }) => (
  <Field label="Save as" line>
    <select className="form-select" value={value} onChange={(e) => set(e.target.value as SaveAs)}>
      <option value="same">Same as now</option><option value="image/jpeg">JPG</option><option value="image/png">PNG</option><option value="image/webp">WebP</option>
    </select>
  </Field>
);

/* ---- resize ---- */

type Resize = { how: 'pixels' | 'percent' | 'print'; preset: string; width: string; height: string; fit: Fit; percent: string; paper: string; trim: 'crop' | 'max'; as: SaveAs };
/** Turn the paper to match the picture. */
const paperFor = (id: string, w: number, h: number) => { const p = PRINT_SIZES.find((s) => s.id === id)!; return w > h ? { width: p.height, height: p.width } : { width: p.width, height: p.height }; };
const resizeJob = (o: Resize, w: number, h: number): Pick<ImageJob, 'width' | 'height' | 'fit' | 'dpi'> => {
  if (o.how === 'percent') return { width: Math.max(1, Math.round((w * Number(o.percent)) / 100)), height: Math.max(1, Math.round((h * Number(o.percent)) / 100)), fit: 'scale' };
  if (o.how === 'print') return { ...paperFor(o.paper, w, h), fit: o.trim, dpi: 300 };
  return { width: Number(o.width) || undefined, height: Number(o.height) || undefined, fit: o.fit };
};
const resize: Spec<Resize> = {
  ...PICTURES, id: 'resize-picture', pick: 'Choose pictures', multiple: true,
  start: { how: 'pixels', preset: '', width: '', height: '', fit: 'max', percent: '50', paper: '4x6', trim: 'crop', as: 'same' },
  Options: ({ o, set, files }) => {
    const first = files.find((f) => f.dims)?.dims;
    const to = first && !checkResize(o) ? plan(first.width, first.height, resizeJob(o, first.width, first.height)) : null;
    return (
      <>
        <Choice label="Size in" value={o.how} onChange={(how) => set({ how })} options={[['pixels', 'Pixels'], ['percent', 'Percent'], ['print', 'Print size']]} />
        {o.how === 'pixels' && (
          <>
            <Field label="Ready sizes">
              <select className="form-select tl-full" value={o.preset} onChange={(e) => { const p = SCREEN_SIZES.find((s) => s.id === e.target.value); set(p ? { preset: p.id, width: String(p.width), height: String(p.height), fit: 'crop' } : { preset: '' }); }}>
                <option value="">My own size</option>
                {SCREEN_SIZES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </Field>
            <Field label="Width" wide={false}><NumberBox value={o.width} placeholder="any" onChange={(width) => set({ width, preset: '' })} /></Field>
            <Field label="Height" wide={false}><NumberBox value={o.height} placeholder="any" onChange={(height) => set({ height, preset: '' })} /></Field>
            {Number(o.width) > 0 && Number(o.height) > 0 ? <Choice label="If the shape is different" value={o.fit} onChange={(fit) => set({ fit })} options={[['crop', 'Trim edges'], ['max', 'Fit inside'], ['scale', 'Stretch']]} /> : <p className="tl-hint is-wide">Give one side and the other follows, so nothing is stretched.</p>}
          </>
        )}
        {o.how === 'percent' && <Slider label="Percent of the original" value={Number(o.percent)} min={5} max={200} step={5} onChange={(v) => set({ percent: String(v) })} show={`${o.percent}%`} />}
        {o.how === 'print' && (
          <>
            <Field label="Paper" line><select className="form-select" value={o.paper} onChange={(e) => set({ paper: e.target.value })}>{PRINT_SIZES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></Field>
            <Choice label="If the shape is different" value={o.trim} onChange={(trim) => set({ trim })} options={[['crop', 'Fill the paper'], ['max', 'Show it all']]} />
          </>
        )}
        <SaveAsField value={o.as} set={(as) => set({ as })} />
        {to && first && <p className="tl-hint is-wide">{first.width} × {first.height} becomes <b>{to.width} × {to.height}</b>{o.how === 'print' ? ' at 300 dots per inch' : ''}.</p>}
      </>
    );
  },
  check: (o) => checkResize(o),
  go: () => 'Resize',
  run: async (files, o, onProgress) => {
    const larger: string[] = [];
    const { outputs, failures } = await eachFile(files, onProgress, async (file) => {
      const type = typeFor(o.as, file);
      const blob = await processImage(file, (w, h) => {
        const job = resizeJob(o, w, h); const to = plan(w, h, job);
        if (to.width > to.crop.width * 1.05) larger.push(file.name);
        return { ...job, type, quality: 0.92 };
      });
      return [{ name: `${stem(file.name)}-resized.${extFor(type)}`, blob }];
    });
    return { outputs, failures, message: `${many(outputs.length, 'picture')} resized.`, notes: larger.length ? [`${files.length === 1 ? 'The new size is' : `${larger.join(', ')}: the new size is`} larger than the original, so it may look soft.`] : [] };
  },
};
function checkResize(o: Resize) {
  if (o.how !== 'pixels') return '';
  if ([o.width, o.height].some((v) => v && !(Number(v) >= 1 && Number.isInteger(Number(v))))) return 'Use whole numbers for the size.';
  return o.width || o.height ? '' : 'Type a width or a height.';
}

/* ---- shrink ---- */

type Shrink = { how: 'quality' | 'under'; quality: number; kb: string; as: 'image/jpeg' | 'image/webp' };
const compress: Spec<Shrink> = {
  ...PICTURES, id: 'compress-picture', pick: 'Choose pictures', multiple: true, start: { how: 'quality', quality: 0.72, kb: '200', as: 'image/jpeg' },
  Options: ({ o, set }) => (
    <>
      <Choice label="How small" value={o.how} onChange={(how) => set({ how })} options={[['quality', 'By quality'], ['under', 'Under a size']]} />
      {o.how === 'quality' ? (
        <>
          <Slider label="Quality" value={o.quality} min={0.3} max={0.95} step={0.01} onChange={(quality) => set({ quality })} show={`${Math.round(o.quality * 100)}%`} />
          <Field label="Save as" line><select className="form-select" value={o.as} onChange={(e) => set({ as: e.target.value as Shrink['as'] })}><option value="image/jpeg">JPG</option><option value="image/webp">WebP</option></select></Field>
        </>
      ) : (
        <>
          <Field label="Largest size, in KB" hint="1 MB is 1024 KB. Handy for forms that refuse large photos."><NumberBox value={o.kb} onChange={(kb) => set({ kb })} /></Field>
          <div className="tl-quick is-wide">{['100', '200', '500', '1024'].map((v) => <button key={v} type="button" onClick={() => set({ kb: v })}>{v === '1024' ? '1 MB' : `${v} KB`}</button>)}</div>
        </>
      )}
    </>
  ),
  check: (o) => (o.how === 'under' && !(Number(o.kb) >= 1) ? 'Type a size in KB.' : ''),
  go: () => 'Compress',
  run: async (files, o, onProgress) => {
    const notes: string[] = []; let before = 0;
    const own = (f: File) => (files.length > 1 ? `${f.name}: ` : '');
    const { outputs, failures } = await eachFile(files, onProgress, async (file) => {
      if (o.how === 'under') {
        const limit = Number(o.kb) * 1024;
        if (file.size <= limit) { notes.push(`${own(file)}already under ${o.kb} KB, so nothing was changed.`); return []; }
        const r = await fitUnder(file, limit);
        const { width } = await PICTURES.inspect(file).then((d) => d.dims!);
        if (!r.reached) notes.push(`${own(file)}${size(r.blob.size)} is the smallest it can go.`);
        else if (r.width < width) notes.push(`${own(file)}now ${r.width} × ${r.height} pixels, because it could not fit at full size.`);
        before += file.size;
        return [{ name: `${stem(file.name)}-small.jpg`, blob: r.blob }];
      }
      const blob = await processImage(file, { type: o.as, quality: o.quality });
      if (blob.size >= file.size) { notes.push(`${own(file)}already smaller than we could make it at this quality, so nothing was changed.`); return []; }
      before += file.size;
      return [{ name: `${stem(file.name)}-small.${extFor(o.as)}`, blob }];
    });
    const after = outputs.reduce((n, f) => n + f.blob.size, 0);
    return { outputs, failures, before, notes: notes.map((n) => n[0].toUpperCase() + n.slice(1)), message: outputs.length ? `${size(before)} is now ${size(after)}.` : 'Nothing to shrink.' };
  },
};

/* ---- change format, turn ---- */

type Convert = { to: 'image/jpeg' | 'image/png' | 'image/webp'; quality: number; background: string };
const convert: Spec<Convert> = {
  ...PICTURES, id: 'convert-picture', pick: 'Choose pictures', multiple: true, start: { to: 'image/jpeg', quality: 0.92, background: '#ffffff' },
  Options: ({ o, set }) => (
    <>
      <Choice label="Change to" value={o.to} onChange={(to) => set({ to })} options={[['image/jpeg', 'JPG'], ['image/png', 'PNG'], ['image/webp', 'WebP']]} />
      {o.to !== 'image/png' && <Slider label="Quality" value={o.quality} min={0.4} max={1} step={0.01} onChange={(quality) => set({ quality })} show={`${Math.round(o.quality * 100)}%`} />}
      {o.to === 'image/jpeg' && <Colour label="Behind see-through areas" value={o.background} onChange={(background) => set({ background })} />}
      <p className="tl-hint is-wide">{o.to === 'image/jpeg' ? 'Opens everywhere. Best for photos.' : o.to === 'image/png' ? 'Keeps see-through areas and sharp edges. Best for logos and screenshots.' : 'Smaller than JPG at the same quality. Best for websites.'}</p>
    </>
  ),
  go: (_, o) => `Convert to ${o.to === 'image/webp' ? 'WebP' : extFor(o.to).toUpperCase()}`,
  run: async (files, o, onProgress) => {
    const { outputs, failures } = await eachFile(files, onProgress, async (file) => [{ name: `${stem(file.name)}.${extFor(o.to)}`, blob: await processImage(file, { type: o.to, quality: o.quality, background: o.background }) }]);
    return { outputs, failures, message: `${many(outputs.length, 'picture')} converted.` };
  },
};

const rotate: Spec<{ angle: '90' | '180' | '270' }> = {
  ...PICTURES, id: 'rotate-picture', pick: 'Choose pictures', multiple: true, start: { angle: '90' },
  Options: ({ o, set }) => <Choice label="Turn" value={o.angle} onChange={(angle) => set({ angle })} options={[['90', 'Right'], ['180', 'Upside down'], ['270', 'Left']]} />,
  go: () => 'Rotate',
  run: async (files, o, onProgress) => {
    const { outputs, failures } = await eachFile(files, onProgress, async (file) => { const type = outType(file); return [{ name: `${stem(file.name)}-rotated.${extFor(type)}`, blob: await processImage(file, { type, quality: 0.94, angle: Number(o.angle) }) }]; });
    return { outputs, failures, message: `${many(outputs.length, 'picture')} turned.` };
  },
};

/* ---- into a PDF, and words out ---- */

const toPdf: Spec<{ paper: PaperChoice; margin: '0' | '24' | '48' }> = {
  ...PICTURES, id: 'picture-to-pdf', pick: 'Choose pictures', multiple: true, order: 'They go into the PDF from top to bottom.', start: { paper: 'a4', margin: '24' },
  Options: ({ o, set }) => (
    <>
      <Choice label="Page size" value={o.paper} onChange={(paper) => set({ paper })} options={[['a4', 'A4'], ['letter', 'Letter'], ['picture', 'Same as picture']]} />
      <Choice label="White edge" value={o.margin} onChange={(margin) => set({ margin })} options={[['0', 'None'], ['24', 'Small'], ['48', 'Wide']]} />
    </>
  ),
  go: (files) => (files.length > 1 ? 'Make one PDF' : 'Make a PDF'),
  run: async (files, o, onProgress) => {
    const { picturesToPdf } = await import('../pdf/fromPictures');
    const { bytes, pages } = await picturesToPdf(files, { paper: o.paper, margin: Number(o.margin) }, onProgress);
    return { outputs: [{ name: files.length === 1 ? `${stem(files[0].name)}.pdf` : 'pictures.pdf', blob: new Blob([bytes], { type: 'application/pdf' }) }], message: `Your PDF has ${many(pages, 'page')}.` };
  },
};

const toText: Spec<object> = {
  ...PICTURES, id: 'picture-to-text', pick: 'Choose pictures', multiple: true, start: {},
  go: () => 'Read the words',
  run: async (files, _, onProgress) => {
    const { readWords } = await import('../ocr');
    const texts: string[] = [];
    const { outputs, failures } = await eachFile(files, onProgress, async (file, p) => {
      const pages = await loadPages(file);
      const read = await readWords(pages.length, async (i) => {
        const page = pages[i];
        // Small letters are read better when the picture is a little larger.
        const grow = Math.min(3, Math.max(1, 1600 / Math.max(page.width, page.height)));
        const { canvas, g } = newCanvas(page.width * grow, page.height * grow);
        g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); g.drawImage(page, 0, 0, canvas.width, canvas.height);
        page.close();
        return canvas;
      }, p);
      const text = read.join('\n\n').trim();
      if (!text) throw new Error('No words were found in this picture.');
      texts.push(text);
      return [{ name: `${stem(file.name)}.txt`, blob: new Blob([text], { type: 'text/plain;charset=utf-8' }) }];
    });
    return { outputs, failures, text: texts.length === 1 ? texts[0] : undefined, message: 'Text ready.', notes: ['Check names and numbers against the picture. English works best.'] };
  },
};

export const ResizePicture = () => <FileTool spec={resize} />;
export const CompressPicture = () => <FileTool spec={compress} />;
export const ConvertPicture = () => <FileTool spec={convert} />;
export const RotatePicture = () => <FileTool spec={rotate} />;
export const PictureToPdf = () => <FileTool spec={toPdf} />;
export const PictureToText = () => <FileTool spec={toText} />;
