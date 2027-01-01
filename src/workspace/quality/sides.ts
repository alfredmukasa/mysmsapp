/** Pages to look at for any document: the original, and the finished file drawn from its own bytes. Never the same file for both. */
import type { Source } from '../Preview';
import type { Box } from './inspect';
import { LOOK, unlike } from './unlike';

export type Side = { source: Source; /** The sheet each page shows. */ names?: string[]; /** It is the document itself and not a drawing of it. */ exact: boolean };
const pages = async (bytes: Blob) => (await import('../Preview')).openPages(bytes);
const pdfOf = (bytes: Uint8Array) => new Blob([bytes as BlobPart], { type: 'application/pdf' });

export async function sideOf(file: File): Promise<Side> {
  const end = file.name.toLowerCase().split('.').pop() ?? '';
  if (end === 'pdf') return { source: await pages(file), exact: true };
  if (end === 'docx') return { source: await pages(pdfOf((await (await import('../pdf/wordToPdf')).wordToPdf(file)).bytes)), exact: false };
  if (/^(xlsx|xlsm|xltx|csv|tsv)$/.test(end)) {
    const [{ readBook }, { sheetPages }, { usualPaper }] = await Promise.all([import('../office/readBook'), import('../office/sheetPages'), import('../paperSize')]);
    const { bytes, names } = await sheetPages(await readBook(file), { paper: usualPaper(), title: file.name }); return { source: await pages(pdfOf(bytes)), names, exact: false };
  }
  if (/^(eml|msg)$/.test(end)) {
    const [{ readMail }, { mailToPdf }, { usualPaper }] = await Promise.all([import('../office/readMail'), import('../office/mailTo'), import('../paperSize')]);
    return { source: await pages(pdfOf((await mailToPdf(await readMail(file), { paper: usualPaper(), attached: 'list', title: file.name })).bytes)), exact: false };
  }
  throw new Error(`Files that end in .${end} can’t be shown here.`);
}

/** Parts of two pages that don't look the same. */
export async function differences(a: Source, b: Source, index: number): Promise<Box[]> {
  if (!a.doc || !b.doc) return []; const { pageCanvas } = await import('../pdf/toText');
  const [p, q] = await Promise.all([a.doc.getPage(index + 1), b.doc.getPage(index + 1)]); const [one, two] = [await pageCanvas(p, LOOK), await pageCanvas(q, LOOK)];
  const found = unlike(one, two); one.width = 0; two.width = 0; return found;
}
