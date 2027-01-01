/** An exact copy: every page of a PDF as one sharp picture, on a Word page of the same size. */
import { Document, HorizontalPositionRelativeFrom, ImageRun, Packer, PageOrientation, Paragraph, TextWrappingType, VerticalPositionRelativeFrom, type ISectionOptions } from 'docx';
import { pageCanvas } from '../pdf/toText';
import { readPdf } from '../pdf/pdfjs';
import type { Loss } from '../office/book';

const DPI = 200; const MOST_PAGES = 200; const MOST_PIXELS = 24_000_000;
/** Word can't make pages longer than 22 inches. */
const LONGEST = 22 * 72;
/** Above this a page is mostly photos, which a good JPG keeps in a tenth of the room. */
const HEAVY = 2_500_000;

const blobOf = (c: HTMLCanvasElement, type: string, quality?: number) => new Promise<Blob>((ok, no) => { c.toBlob((b) => (b ? ok(b) : no(new Error('This browser ran out of room for a page this large.'))), type, quality); });

export async function copyPages(pdf: Blob, { title, names }: { title: string; /** What each page is called, such as the name of its sheet. */ names?: string[] }, onProgress?: (pct: number) => void, signal?: AbortSignal): Promise<{ blob: Blob; pages: number; losses: Loss[] }> {
  const doc = await readPdf(pdf); const losses: Loss[] = [];
  try {
    if (doc.numPages > MOST_PAGES) throw new Error(`An exact copy can hold up to ${MOST_PAGES} pages, and this has ${doc.numPages}. Split the PDF first, or choose Smart Conversion.`);
    const sections: ISectionOptions[] = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      signal?.throwIfAborted();
      const page = await doc.getPage(n); const { width, height } = page.getViewport({ scale: 1 });
      const long = Math.max(width, height); const fit = Math.min(1, LONGEST / long); if (fit < 1) losses.push({ what: `Page ${n} is larger than Word allows, so it was made smaller.`, where: `Page ${n}`, mild: true });
      const sharp = Math.min((long / 72) * DPI, long * Math.sqrt(MOST_PIXELS / (width * height)));
      const canvas = await pageCanvas(page, sharp); let type: 'png' | 'jpg' = 'png'; let blob = await blobOf(canvas, 'image/png');
      if (blob.size > HEAVY) { const small = await blobOf(canvas, 'image/jpeg', 0.94); if (small.size < blob.size * 0.6) { blob = small; type = 'jpg'; } }
      canvas.width = 0; page.cleanup();
      const [w, h] = [width * fit, height * fit]; const px = (pt: number) => (pt * 96) / 72;
      sections.push({
        properties: { page: { size: { width: Math.round(Math.min(w, h) * 20), height: Math.round(Math.max(w, h) * 20), orientation: w > h ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT }, margin: { top: 720, bottom: 360, left: 720, right: 720, header: 0, footer: 0 } } },
        children: [new Paragraph({ spacing: { before: 0, after: 0, line: 20, lineRule: 'exact' }, children: [new ImageRun({
          type, data: new Uint8Array(await blob.arrayBuffer()), transformation: { width: px(w), height: px(h) }, altText: { name: `Page ${n}`, description: `Page ${n} of ${doc.numPages}${names?.[n - 1] ? `, ${names[n - 1]}` : ''}, saved as a picture`, title: '' },
          floating: { horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: 0 }, verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: 0 }, wrap: { type: TextWrappingType.NONE }, allowOverlap: true, behindDocument: false },
        })] })],
      });
      onProgress?.(Math.round((n / doc.numPages) * 95));
      await new Promise((r) => { setTimeout(r); });
    }
    return { blob: await Packer.toBlob(new Document({ title, sections })), pages: sections.length, losses };
  } finally { void doc.destroy(); }
}
