/** Makes the photo file, the sheet to print, or the page of rules to take to a photographer. */
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont } from 'pdf-lib';
import { canvasToBlob, loadBitmap, newCanvas, processImage, withDensity, type Box, type ImageJob } from '../images';
import { CHECKED, factsOf, headShare, shapeOf, type Rule } from './rules';
import { PAPERS, frameFor, layout, ruleFor, sizeFor, type Paper, type Passport } from './frame';

export type Made = { name: string; blob: Blob; notes: string[]; did: string };
const KB = 1024;
const round = (bytes: number) => `${Math.round(bytes / KB).toLocaleString('en')} KB`;
const slug = (r: Rule) => (r.id === 'own' ? 'photo' : `${r.country} ${r.label}`.normalize('NFD').replace(/[^\w ]/g, '').trim().toLowerCase().replace(/ +/g, '-'));

/** As sharp as fits under their largest size. When it comes out smaller than their smallest, it is saved at full quality. */
async function saveFor(file: File, job: Omit<ImageJob, 'type'>, kb?: [number, number]): Promise<Blob> {
  const limit = kb?.[1] ? kb[1] * KB : undefined;
  const first = await processImage(file, { ...job, type: 'image/jpeg', quality: 0.95, limit });
  return kb && first.size < kb[0] * KB ? processImage(file, { ...job, type: 'image/jpeg', quality: 1, limit }) : first;
}
const sizeNotes = (blob: Blob, kb?: [number, number]) => [
  ...(kb && blob.size < kb[0] * KB ? [`The file is ${round(blob.size)}, and they want at least ${kb[0]} KB.`] : []),
  ...(kb?.[1] && blob.size > kb[1] * KB ? [`The file is ${round(blob.size)}, and they want at most ${kb[1]} KB.`] : []),
];

/** `photo` may only be left out when the answer is a page of rules. */
export async function makePassport(photo: File | null, o: Passport): Promise<Made> {
  const rule = ruleFor(o)!;
  const turn = o.turn ?? 0;
  if (rule.way === 'studio') return { name: `${slug(rule)}-rules.pdf`, blob: await ruleSheet(rule), notes: [], did: 'Photo rules' };
  const file = photo!;
  const stem = file.name.replace(/\.[^.]+$/, '');
  if (rule.way === 'whole') {
    const bitmap = await loadBitmap(file);
    const [w, h] = turn % 180 ? [bitmap.height, bitmap.width] : [bitmap.width, bitmap.height];
    bitmap.close();
    const [least, tall] = rule.px!.min;
    if (w < least || h < tall) throw new Error(`Too few pixels: ${w} × ${h}, and they want at least ${least} × ${tall}. Use a larger photo.`);
    const [low, high] = rule.kb!;
    const fine = file.type === 'image/jpeg' && !turn && file.size >= low * KB && file.size <= high * KB;
    const blob = fine ? file : await saveFor(file, { turn }, rule.kb);
    return { name: `${stem}-${slug(rule)}.jpg`, blob, notes: sizeNotes(blob, rule.kb), did: 'Passport photo' };
  }
  const { frame } = frameFor(rule, o.head!, o.photo!);
  if (o.sheetFor !== 'none' && rule.mm) return { ...await sheet(file, o, frame, rule.mm, stem), notes: [], did: 'Passport photo sheet' };
  const to = sizeFor(rule, frame);
  const blob = await saveFor(file, { turn, crop: frame, width: to.width, height: to.height, fit: 'scale', dpi: to.dpi }, rule.kb);
  return { name: `${stem}-${slug(rule)}.jpg`, blob, notes: sizeNotes(blob, rule.kb), did: 'Passport photo' };
}

/* ---- the sheet to print ---- */

const RULER = 50;
const TICK = 2.2; // cut marks stay between the photos, so no line is left on them
const marks = ({ x, y }: { x: number; y: number }, [w, h]: [number, number]) => [x, x + w].flatMap((cx, i) => [y, y + h].flatMap((cy, j) => {
  const [out, down] = [i ? 1 : -1, j ? 1 : -1];
  return [[cx + out * 0.4, cy, cx + out * TICK, cy], [cx, cy + down * 0.4, cx, cy + down * TICK]];
}));
const SAY = 'This line is 50 mm. Print at 100%, not “fit to page”.';

async function sheet(file: File, o: Passport, frame: Box, mm: [number, number], stem: string) {
  const paper = o.sheetFor as Exclude<Paper, 'none'>;
  const plan = layout(paper, mm, Number(o.copies) || undefined);
  if (!plan.spots.length) throw new Error('This photo is larger than the paper. Choose a larger sheet.');
  // Paper shows more than a screen, so the prints are cut from the original again.
  const width = Math.min(frame.width, (mm[0] / 25.4) * 600);
  const one = await processImage(file, { turn: o.turn ?? 0, crop: frame, width: Math.round(width), height: Math.round((width * mm[1]) / mm[0]), fit: 'scale', type: 'image/jpeg', quality: 0.95 });
  const { ruler } = plan;
  if (paper === '4x6') {
    const per = 300 / 25.4; // a picture, because that is what photo shops take
    const { canvas, g } = newCanvas(plan.width * per, plan.height * per);
    g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);
    const picture = await createImageBitmap(one);
    g.strokeStyle = '#999'; g.fillStyle = '#555'; g.lineWidth = 1.5;
    const line = ([x1, y1, x2, y2]: number[]) => { g.beginPath(); g.moveTo(x1 * per, y1 * per); g.lineTo(x2 * per, y2 * per); g.stroke(); };
    for (const at of plan.spots) { g.drawImage(picture, at.x * per, at.y * per, mm[0] * per, mm[1] * per); marks(at, mm).forEach(line); }
    picture.close();
    if (ruler) {
      line(ruler.down ? [ruler.x, ruler.y, ruler.x, ruler.y + RULER] : [ruler.x, ruler.y, ruler.x + RULER, ruler.y]);
      g.save(); g.translate(ruler.x * per, ruler.y * per); if (ruler.down) g.rotate(Math.PI / 2);
      g.font = `${1.9 * per}px Helvetica, Arial, sans-serif`; g.fillText(SAY, 0, (ruler.down ? -1 : 2.8) * per); g.restore();
    }
    return { name: `${stem}-4x6-sheet.jpg`, blob: await withDensity(await canvasToBlob(canvas, 'image/jpeg', 0.95), 300) };
  }
  const doc = await PDFDocument.create();
  const pt = 72 / 25.4;
  const page = doc.addPage([plan.width * pt, plan.height * pt]);
  const flip = (y: number) => (plan.height - y) * pt;
  const picture = await doc.embedJpg(await one.arrayBuffer());
  const line = ([x1, y1, x2, y2]: number[]) => page.drawLine({ start: { x: x1 * pt, y: flip(y1) }, end: { x: x2 * pt, y: flip(y2) }, thickness: 0.35, color: rgb(0.6, 0.6, 0.6) });
  for (const at of plan.spots) { page.drawImage(picture, { x: at.x * pt, y: flip(at.y + mm[1]), width: mm[0] * pt, height: mm[1] * pt }); marks(at, mm).forEach(line); }
  if (ruler) {
    line(ruler.down ? [ruler.x, ruler.y, ruler.x, ruler.y + RULER] : [ruler.x, ruler.y, ruler.x + RULER, ruler.y]);
    page.drawText(SAY, { x: (ruler.down ? ruler.x + 1 : ruler.x) * pt, y: flip(ruler.down ? ruler.y : ruler.y + 3), size: 6.5, font: await doc.embedFont(StandardFonts.Helvetica), color: rgb(0.35, 0.35, 0.35), rotate: degrees(ruler.down ? -90 : 0) });
  }
  return { name: `${stem}-${paper}-sheet.pdf`, blob: new Blob([await doc.save()], { type: 'application/pdf' }) };
}

/* ---- the page for the photographer ---- */

const wrap = (text: string, font: PDFFont, size: number, width: number) => text.split(' ').reduce<string[]>((lines, word) => {
  const longer = `${lines[lines.length - 1]} ${word}`.trim();
  if (font.widthOfTextAtSize(longer, size) <= width || !lines[lines.length - 1]) lines[lines.length - 1] = longer; else lines.push(word);
  return lines;
}, ['']);

export async function ruleSheet(rule: Rule): Promise<Blob> {
  const doc = await PDFDocument.create();
  const pt = 72 / 25.4;
  const [w, h] = ['Canada', 'United States'].includes(rule.country) ? PAPERS.letter : PAPERS.a4;
  const page = doc.addPage([w * pt, h * pt]);
  const [plain, bold] = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)];
  const [ink, soft] = [rgb(0.1, 0.1, 0.1), rgb(0.4, 0.4, 0.4)];
  const left = 20 * pt;
  let y = (h - 24) * pt;
  const say = (text: string, { size = 11, font = plain, x = left, width = w * pt - left * 2, color = ink, gap = 0 } = {}) => {
    for (const line of wrap(text, font, size, width)) { page.drawText(line, { x, y, size, font, color }); y -= size * 1.4; }
    y -= gap;
  };
  say(`${rule.country}: photo rules`, { size: 20, font: bold, gap: 2 });
  say(rule.label, { size: 13, color: soft, gap: 14 });
  // The frame at its real size, or 50 mm wide when there is only a digital file.
  const mm = rule.mm ?? [50, 50 / shapeOf(rule)];
  const top = y + 8;
  const column = w * pt - left - mm[0] * pt - 24 * pt;
  for (const [name, value] of factsOf(rule)) { say(name, { size: 9.5, font: bold, color: soft, width: column - left }); say(value, { size: 12, width: column - left, gap: 7 }); }
  const box = { x: w * pt - left - mm[0] * pt, y: top - mm[1] * pt };
  page.drawRectangle({ ...box, width: mm[0] * pt, height: mm[1] * pt, borderWidth: 0.8, borderColor: ink });
  const [low, high] = headShare(rule);
  const share = (low + high) / 2;
  const chin = box.y + mm[1] * pt * (1 - share) * 0.62;
  const tall = mm[1] * pt * share;
  page.drawEllipse({ x: box.x + (mm[0] * pt) / 2, y: chin + tall / 2, xScale: tall * 0.37, yScale: tall / 2, borderWidth: 0.8, borderColor: soft });
  page.drawText(rule.mm ? 'Real size when printed at 100%' : 'Shape only, not the real size', { x: box.x, y: box.y - 11, size: 7.5, font: plain, color: soft });
  y = Math.min(y, box.y - 26);
  for (const note of rule.notes ?? []) say(`•  ${note}`, { size: 11, gap: 4 });
  y -= 10;
  say(`${rule.seen === 'page' ? `Read on the official page on ${CHECKED}` : `Taken from a summary of the official page on ${CHECKED}`}. Rules change, so look at the page again:`, { size: 9, color: soft });
  for (let rest = rule.url; rest; rest = rest.slice(95)) say(rest.slice(0, 95), { size: 9, color: soft });
  return new Blob([await doc.save()], { type: 'application/pdf' });
}
