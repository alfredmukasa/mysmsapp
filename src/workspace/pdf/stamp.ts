/** Page numbers, Bates numbers and watermarks. */
import { PDFDocument, PDFFont, PDFImage, PDFName, PDFOperator, PDFOperatorNames, PDFPage, StandardFonts, degrees, rgb } from 'pdf-lib';

export type Spot = 'bottom-center' | 'bottom-right' | 'bottom-left' | 'top-center' | 'top-right' | 'top-left';

/** The page as people see it: turned pages and pages whose corner is not at zero both read normally. */
function view(page: PDFPage) {
  const m = page.getMediaBox(); const c = page.getCropBox();
  const x = Math.max(m.x, c.x); const y = Math.max(m.y, c.y);
  const w = Math.min(m.x + m.width, c.x + c.width) - x; const h = Math.min(m.y + m.height, c.y + c.height) - y;
  const turn = ((page.getRotation().angle % 360) + 360) % 360;
  const sideways = turn === 90 || turn === 270;
  return {
    turn, width: sideways ? h : w, height: sideways ? w : h,
    /** From “right and up on the screen” to the page's own coordinates. */
    at: (vx: number, vy: number) => (turn === 90 ? { x: x + w - vy, y: y + vx } : turn === 180 ? { x: x + w - vx, y: y + h - vy } : turn === 270 ? { x: x + vy, y: y + h - vx } : { x: x + vx, y: y + vy }),
  };
}

/** Marks what is drawn as decoration, so a screen reader does not read it out on every page. */
function asDecoration(page: PDFPage, draw: () => void) {
  page.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContent, [PDFName.of('Artifact')]));
  draw();
  page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
}

const MARGIN = 26;
export async function stampPages(doc: PDFDocument, textFor: (index: number, count: number) => string, { spot, size }: { spot: Spot; size: number }) {
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  pages.forEach((page, i) => {
    const words = textFor(i, pages.length);
    if (!words) return;
    const v = view(page);
    const wide = font.widthOfTextAtSize(words, size);
    const vx = spot.endsWith('left') ? MARGIN : spot.endsWith('right') ? v.width - MARGIN - wide : (v.width - wide) / 2;
    const vy = spot.startsWith('top') ? v.height - MARGIN - size * 0.72 : MARGIN;
    asDecoration(page, () => page.drawText(words, { ...v.at(vx, vy), size, font, color: rgb(0.1, 0.1, 0.1), rotate: degrees(v.turn) }));
  });
}

export const canType = (font: PDFFont, words: string) => { try { font.encodeText(words); return true; } catch { return false; } };

/** Words the built-in PDF letters don't cover (Arabic, Chinese, emoji…) are drawn by the browser instead. */
async function pictureOf(doc: PDFDocument, words: string, colour: string): Promise<PDFImage> {
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  const face = '700 160px sans-serif';
  g.font = face;
  c.width = Math.min(8000, Math.ceil(g.measureText(words).width) + 20); c.height = 220;
  g.font = face; g.fillStyle = colour; g.textBaseline = 'middle'; g.fillText(words, 10, 110);
  const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('The watermark could not be drawn.'))), 'image/png'));
  return doc.embedPng(await blob.arrayBuffer());
}

export async function watermark(doc: PDFDocument, words: string, { opacity, slant, colour }: { opacity: number; slant: boolean; colour: string }) {
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const typed = canType(font, words);
  const image = typed ? null : await pictureOf(doc, words, colour);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16) / 255);
  for (const page of doc.getPages()) {
    const v = view(page);
    const lean = slant ? Math.atan2(v.height, v.width) : 0;
    const room = (slant ? Math.hypot(v.width, v.height) : v.width) * 0.72;
    const ratio = image ? image.height / image.width : 0;
    const size = image ? 0 : Math.min(room / font.widthOfTextAtSize(words, 1), v.height * 0.22);
    const wide = image ? Math.min(room, (v.height * 0.22) / ratio) : font.widthOfTextAtSize(words, size);
    const tall = image ? wide * ratio : size * 0.72;
    // Start so that the middle of the words is the middle of the page.
    const vx = v.width / 2 - (wide / 2) * Math.cos(lean) + (tall / 2) * Math.sin(lean);
    const vy = v.height / 2 - (wide / 2) * Math.sin(lean) - (tall / 2) * Math.cos(lean);
    const place = { ...v.at(vx, vy), rotate: degrees(v.turn + (lean * 180) / Math.PI), opacity };
    asDecoration(page, () => (image ? page.drawImage(image, { ...place, width: wide, height: tall }) : page.drawText(words, { ...place, size, font, color: rgb(r, g, b) })));
  }
}
