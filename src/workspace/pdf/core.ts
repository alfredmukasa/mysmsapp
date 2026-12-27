/** Opening, rearranging, splitting and joining PDFs on the person's own device. */
import {
  PDFArray, PDFContentStream, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFObject, PDFObjectCopier,
  PDFPage, PDFPageLeaf, PDFRawStream, PDFRef, PDFStream, PDFString, decodePDFRawStream, degrees,
} from 'pdf-lib';

const N = (name: string) => PDFName.of(name);
export type PagePick = { index: number; /** Extra clockwise turn in degrees. */ turn?: number };

export const SIGNED_NOTE = 'This PDF had a digital signature. Changing the file ends that signature, so keep the original too.';

/** Opens a PDF, or says in plain words why it can't be opened. */
export async function openPdf(file: Blob & { name?: string }): Promise<PDFDocument> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
    if (!doc.getPageCount()) throw new Error('empty');
  } catch (e) {
    throw new Error(pdfProblem(e));
  }
  return doc;
}

export const pdfProblem = (e: unknown) => (/encrypted|password/i.test(e instanceof Error ? `${e.name} ${e.message}` : '')
  ? 'This PDF is protected with a password. Remove the password first, then try again.'
  : 'This PDF can’t be opened. It may be damaged or not finished downloading.');

export const isSigned = (doc: PDFDocument) => doc.context.enumerateIndirectObjects().some(([, o]) => o instanceof PDFDict && o.has(N('ByteRange')));

export const pdfBlob = (bytes: Uint8Array) => new Blob([bytes], { type: 'application/pdf' });

/** Removes everything the document no longer uses, so nothing that was taken out stays hidden in the file. */
export function sweep(doc: PDFDocument) {
  const { context } = doc;
  const { Root, Info } = context.trailerInfo;
  const seen = new Set<PDFObject>();
  const todo: Array<PDFObject | undefined> = [Root, Info];
  while (todo.length) {
    const o = todo.pop();
    if (o instanceof PDFRef) { if (!seen.has(o)) { seen.add(o); todo.push(context.lookup(o)); } }
    else if (o instanceof PDFDict) todo.push(...o.values());
    else if (o instanceof PDFArray) todo.push(...o.asArray());
    else if (o instanceof PDFStream) todo.push(o.dict);
  }
  for (const [ref] of context.enumerateIndirectObjects()) if (!seen.has(ref)) context.delete(ref);
}

/* ---- taking pages out ---- */

const text = new TextDecoder('latin1');
/** The drawing commands of a page or form, or null when they are stored in a way we can't read. */
function commands(o: PDFObject | undefined): string | null {
  try {
    if (o instanceof PDFRawStream) return text.decode(decodePDFRawStream(o).decode());
    if (o instanceof PDFContentStream) return text.decode(o.getUnencodedContents());
    if (o instanceof PDFArray) {
      const parts = o.asArray().map((_, i) => commands(o.lookup(i)));
      return parts.includes(null) ? null : parts.join('\n');
    }
  } catch { /* fall through */ }
  return o === undefined ? '' : null;
}

/** Many PDFs list every picture on every page. Keep only the ones this page draws. */
function dropUnusedPictures(page: PDFPage) {
  const { context } = page.doc;
  const resources = page.node.Resources();
  const pictures = resources?.lookup(N('XObject'));
  if (!resources || !(pictures instanceof PDFDict)) return;
  const used = new Set<PDFName>();
  const scan = [commands(page.node.Contents())];
  while (scan.length) {
    const code = scan.pop();
    if (code === null) return; // unreadable: leave everything in place
    for (const [, name] of (code ?? '').matchAll(/\/([^\s/<>[\](){}%]+)\s+Do\b/g)) {
      const key = N(name);
      if (used.has(key)) continue;
      used.add(key);
      const form = pictures.lookup(key);
      if (form instanceof PDFRawStream && form.dict.get(N('Subtype')) === N('Form') && !form.dict.has(N('Resources'))) scan.push(commands(form));
    }
  }
  const own = resources.clone(context);
  const kept = pictures.clone(context);
  for (const key of kept.keys()) if (!used.has(key)) kept.delete(key);
  own.set(N('XObject'), kept);
  page.node.set(N('Resources'), own);
}

/** Screen-reader tags that belong to pages that were taken out go with them. */
function pruneTags(doc: PDFDocument, gone: Set<PDFObject>) {
  const { context } = doc;
  const root = doc.catalog.lookup(N('StructTreeRoot'));
  if (!(root instanceof PDFDict)) return;
  const seen = new Set<PDFObject>();
  const keep = (kid: PDFObject, page: PDFObject | undefined): boolean => {
    if (kid instanceof PDFNumber) return !page || !gone.has(page);
    const o = context.lookup(kid);
    if (!(o instanceof PDFDict) || seen.has(o)) return false;
    seen.add(o);
    const here = o.get(N('Pg')) ?? page;
    const lost = Boolean(here && gone.has(here));
    const type = o.get(N('Type'));
    if (type === N('MCR') || type === N('OBJR')) return !lost;
    const kids = o.lookup(N('K'));
    let stays = !lost;
    if (kids instanceof PDFArray) {
      const left = kids.asArray().filter((k) => keep(k, here));
      stays = left.length > 0;
      o.set(N('K'), context.obj(left));
    } else if (kids !== undefined) stays = keep(o.get(N('K'))!, here);
    if (!stays && kid instanceof PDFRef) context.delete(kid);
    return stays;
  };
  const top = root.lookup(N('K'));
  if (top instanceof PDFArray) root.set(N('K'), context.obj(top.asArray().filter((k) => keep(k, undefined))));
  else if (top !== undefined && !keep(root.get(N('K'))!, undefined)) root.delete(N('K'));
}

/** Form boxes that sat on pages that were taken out are removed with their answers. */
function pruneFields(doc: PDFDocument, fields: PDFArray, seen = new Set<PDFObject>()) {
  for (let i = fields.size() - 1; i >= 0; i -= 1) {
    const ref = fields.get(i);
    const field = doc.context.lookup(ref);
    if (!(field instanceof PDFDict) || seen.has(field)) { fields.remove(i); continue; }
    seen.add(field);
    const kids = field.lookup(N('Kids'));
    if (!(kids instanceof PDFArray)) continue;
    pruneFields(doc, kids, seen);
    if (!kids.size()) { fields.remove(i); if (ref instanceof PDFRef) doc.context.delete(ref); }
  }
}

/**
 * Keep these pages, in this order, turned as asked. What belonged to the other pages is really
 * removed from the file, not just hidden.
 */
export function arrange(doc: PDFDocument, picks: PagePick[]) {
  const { context, catalog } = doc;
  const all = doc.getPages();
  const chosen = picks.map((p) => all[p.index]);
  if (!chosen.length || chosen.includes(undefined as never)) throw new Error('Choose at least one page to keep.');

  // Pages may borrow their size and contents list from a parent; give each its own before moving it.
  for (const page of chosen) {
    for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate'].map(N)) {
      if (page.node.has(key)) continue;
      const value = page.node.getInheritableAttribute(key);
      if (value) page.node.set(key, value);
    }
  }
  picks.forEach(({ turn }, i) => { if (turn) chosen[i].setRotation(degrees((((chosen[i].getRotation().angle + turn) % 360) + 360) % 360)); });

  const removed = all.filter((p) => !chosen.includes(p));
  if (removed.length) {
    const gone = new Set<PDFObject>(removed.map((p) => p.ref));
    pruneTags(doc, gone);
    for (const page of removed) {
      for (const a of page.node.Annots()?.asArray() ?? []) if (a instanceof PDFRef) context.delete(a);
      context.delete(page.ref);
    }
    const form = catalog.lookup(N('AcroForm'));
    if (form instanceof PDFDict) {
      form.delete(N('XFA')); // a second copy of every answer
      const fields = form.lookup(N('Fields'));
      if (fields instanceof PDFArray) pruneFields(doc, fields);
    }
    catalog.delete(N('Outlines')); // bookmark titles quote the pages that are gone
    catalog.delete(N('OpenAction'));
    chosen.forEach(dropUnusedPictures);
  }
  if (removed.length || picks.some((p, i) => p.index !== i)) catalog.delete(N('PageLabels'));

  const tree = catalog.get(N('Pages')) as PDFRef;
  const root = catalog.Pages();
  root.set(N('Kids'), context.obj(chosen.map((p) => p.ref)));
  root.set(N('Count'), PDFNumber.of(chosen.length));
  chosen.forEach((p) => p.node.set(N('Parent'), tree));
  sweep(doc);
}

export async function arranged(file: Blob, picks: PagePick[]): Promise<Uint8Array> {
  const doc = await openPdf(file);
  arrange(doc, picks);
  return doc.save();
}

/* ---- joining ---- */

const titleOf = (name: string) => name.replace(/\.pdf$/i, '');

/** Joins PDFs in order. Links, form boxes and bookmarks keep working, and each file gets a bookmark. */
export async function mergePdfs(files: File[], onProgress?: (pct: number) => void): Promise<{ bytes: Uint8Array; signed: boolean; pages: number }> {
  const out = await PDFDocument.create();
  const { context, catalog } = out;
  const fields: PDFObject[] = [];
  const marks: PDFRef[] = [];
  let formSettings: PDFDict | undefined;
  let signed = false;

  for (const [n, file] of files.entries()) {
    const src = await openPdf(file).catch((e: Error) => { throw new Error(`${file.name}: ${e.message}`); });
    signed ||= isSigned(src);
    // One copier for the whole file, so a link to page 5 still leads to page 5.
    const copier = PDFObjectCopier.for(src.context, context);
    const refs = src.getPages().map((p) => copier.copy(p.ref));
    for (const ref of refs) {
      const page = PDFPage.of(context.lookup(ref) as PDFPageLeaf, ref, out);
      page.node.delete(N('StructParents')); // the tags it pointed to are not copied
      out.addPage(page);
    }

    const form = src.catalog.lookup(N('AcroForm'));
    if (form instanceof PDFDict) {
      const own = form.lookup(N('Fields'));
      for (const f of own instanceof PDFArray ? own.asArray() : []) {
        const copy = copier.copy(f);
        const field = context.lookup(copy);
        // Two files may both have a box called “Name”; they must stay separate.
        const name = field instanceof PDFDict ? field.lookup(N('T')) : undefined;
        if (files.length > 1 && field instanceof PDFDict && (name instanceof PDFString || name instanceof PDFHexString)) field.set(N('T'), PDFHexString.fromText(`${name.decodeText()} (${n + 1})`));
        fields.push(copy);
      }
      const settings = copier.copy(form);
      if (!formSettings) formSettings = settings;
      else {
        const have = formSettings.lookup(N('DR')); const more = settings.lookup(N('DR'));
        const haveFonts = have instanceof PDFDict ? have.lookup(N('Font')) : undefined; const moreFonts = more instanceof PDFDict ? more.lookup(N('Font')) : undefined;
        if (haveFonts instanceof PDFDict && moreFonts instanceof PDFDict) moreFonts.entries().forEach(([k, v]) => { if (!haveFonts.has(k)) haveFonts.set(k, v); });
        else if (!haveFonts && more) formSettings.set(N('DR'), more);
      }
    }

    // A bookmark for this file, with the file's own bookmarks inside it.
    const inside = src.catalog.get(N('Outlines'));
    const copied = inside ? context.lookup(copier.copy(inside)) : undefined;
    const own = copied instanceof PDFDict ? copied : undefined;
    const mark = context.obj({ Title: PDFHexString.fromText(titleOf(file.name)), Dest: [refs[0], 'Fit'] }) as PDFDict;
    const ref = context.register(mark);
    let kid = own?.get(N('First'));
    if (own && kid) {
      mark.set(N('First'), kid); mark.set(N('Last'), own.get(N('Last')) ?? kid);
      let count = 0;
      for (const seen = new Set<PDFObject>(); kid && !seen.has(kid); count += 1) { seen.add(kid); const k: PDFObject | undefined = context.lookup(kid); if (!(k instanceof PDFDict)) break; k.set(N('Parent'), ref); kid = k.get(N('Next')); }
      mark.set(N('Count'), PDFNumber.of(-count));
    }
    marks.push(ref);
    onProgress?.(Math.round(((n + 1) / files.length) * 90));
  }

  if (formSettings) {
    formSettings.set(N('Fields'), context.obj(fields));
    ['XFA', 'CO', 'SigFlags'].forEach((k) => formSettings!.delete(N(k)));
    catalog.set(N('AcroForm'), context.register(formSettings));
  }
  const outline = context.obj({ Type: 'Outlines', First: marks[0], Last: marks[marks.length - 1], Count: marks.length }) as PDFDict;
  const outlineRef = context.register(outline);
  marks.forEach((ref, i) => {
    const m = context.lookup(ref) as PDFDict;
    m.set(N('Parent'), outlineRef);
    if (i) m.set(N('Prev'), marks[i - 1]);
    if (marks[i + 1]) m.set(N('Next'), marks[i + 1]);
  });
  catalog.set(N('Outlines'), outlineRef);
  await out.flush();
  sweep(out);
  return { bytes: await out.save(), signed, pages: out.getPageCount() };
}

/* ---- splitting ---- */

/** “1-3, 5, 8-” as lists of page positions, one list for each part. Throws in plain words when a page is not there. */
export function pageParts(input: string, count: number): number[][] {
  const parts = input.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean).map((token) => {
    const m = /^(\d+)?\s*(-|–|to)?\s*(\d+)?$/i.exec(token);
    if (!m || (!m[1] && !m[3])) throw new Error(`“${token}” is not a page number. Write pages like 1-3, 5, 8-10.`);
    const from = m[1] ? Number(m[1]) : 1;
    const to = m[2] ? (m[3] ? Number(m[3]) : count) : from;
    const wrong = [from, to].find((n) => n < 1 || n > count);
    if (wrong !== undefined) throw new Error(`There is no page ${wrong}. This PDF has ${count} page${count === 1 ? '' : 's'}.`);
    const step = to < from ? -1 : 1;
    return Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => from + i * step - 1);
  });
  return parts;
}

/** Every page named in the text once, in page order. Blank means every page. */
export const pageSet = (input: string, count: number): number[] => (input.trim() ? [...new Set(pageParts(input, count).flat())].sort((a, b) => a - b) : Array.from({ length: count }, (_, i) => i));

export async function splitPdf(file: Blob, parts: number[][], onProgress?: (pct: number) => void): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  for (const part of parts) {
    out.push(await arranged(file, part.map((index) => ({ index }))));
    onProgress?.(Math.round((out.length / parts.length) * 100));
    await new Promise((r) => { setTimeout(r); }); // let the page breathe on a long split
  }
  return out;
}
