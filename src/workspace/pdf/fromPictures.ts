/** Places pictures in a PDF, one on each page. */
import { PDFDocument } from 'pdf-lib';
import { canvasToBlob, loadPages, newCanvas } from '../images';

const PAPER = { a4: [595.28, 841.89], letter: [612, 792] } as const;
export type PaperChoice = keyof typeof PAPER | 'picture';

export async function picturesToPdf(files: File[], { paper, margin }: { paper: PaperChoice; margin: number }, onProgress?: (pct: number) => void): Promise<{ bytes: Uint8Array; pages: number }> {
  const doc = await PDFDocument.create();
  for (const [n, file] of files.entries()) {
    for (const picture of await loadPages(file)) {
      const wide = picture.width > picture.height;
      // Without a paper size the page takes the shape of the picture, and is never longer than an A4 sheet.
      const own = Math.min(0.75, PAPER.a4[1] / Math.max(picture.width, picture.height));
      const [short, long] = paper === 'picture' ? [0, 0] : PAPER[paper];
      const [pw, ph] = paper === 'picture' ? [picture.width * own + margin * 2, picture.height * own + margin * 2] : wide ? [long, short] : [short, long];
      const fit = Math.min((pw - margin * 2) / picture.width, (ph - margin * 2) / picture.height, paper === 'picture' ? own : 0.75);
      const [w, h] = [picture.width * fit, picture.height * fit];
      const shrink = Math.min(1, 300 / 72 / (picture.width / w)); // 300 dots per inch is as sharp as print gets
      const { canvas, g } = newCanvas(picture.width * shrink, picture.height * shrink);
      g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(picture, 0, 0, canvas.width, canvas.height);
      picture.close();
      const image = await doc.embedJpg(await (await canvasToBlob(canvas, 'image/jpeg', 0.92)).arrayBuffer());
      doc.addPage([pw, ph]).drawImage(image, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
    }
    onProgress?.(Math.round(((n + 1) / files.length) * 95));
  }
  return { bytes: await doc.save(), pages: doc.getPageCount() };
}
