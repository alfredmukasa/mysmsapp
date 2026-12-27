/** Resize, crop and rotate: what someone has chosen in the picture editor, and what that means for a picture. */
import { plan, type Box, type Fit, type ImageJob, type PictureType } from './images';

export type Tab = 'resize' | 'crop' | 'rotate';
export type Shape = 'free' | '1:1' | '4:5' | '4:3' | '3:2' | '16:9' | '9:16';
export type SaveAs = 'same' | PictureType;
export type Edit = {
  /** The part of the editor that is open. All three parts count when the picture is saved. */
  tab: Tab;
  how: 'pixels' | 'percent' | 'print';
  preset: string; width: string; height: string; fit: Fit; percent: string;
  /** Never larger than it is. */
  small: boolean;
  sheet: string; sheetWidth: string; sheetHeight: string; unit: Unit; dpi: string;
  crop: Box | null; shape: Shape;
  turn: number; mirror: boolean; tilt: number;
  as: SaveAs;
  /** The largest the file may be, in KB. */
  limit: string;
};
export const startEdit: Edit = {
  tab: 'resize', how: 'pixels', preset: '', width: '', height: '', fit: 'max', percent: '50', small: false,
  sheet: '4x6', sheetWidth: '', sheetHeight: '', unit: 'cm', dpi: '300',
  crop: null, shape: 'free', turn: 0, mirror: false, tilt: 0, as: 'same', limit: '',
};

/* ---- sizes people ask for ---- */

type Ready = { id: string; label: string; width: number; height: number };
export const READY: Array<{ label: string; sizes: Ready[] }> = [
  { label: 'Social media', sizes: [
    { id: 'square', label: 'Square post · 1080 × 1080', width: 1080, height: 1080 },
    { id: 'portrait', label: 'Portrait post · 1080 × 1350', width: 1080, height: 1350 },
    { id: 'story', label: 'Story or reel · 1080 × 1920', width: 1080, height: 1920 },
    { id: 'wide', label: 'Video cover · 1280 × 720', width: 1280, height: 720 },
    { id: 'profile', label: 'Profile photo · 400 × 400', width: 400, height: 400 },
  ] },
  { label: 'Screens', sizes: [
    { id: 'hd', label: 'HD · 1366 × 768', width: 1366, height: 768 },
    { id: 'fhd', label: 'Full HD · 1920 × 1080', width: 1920, height: 1080 },
    { id: '4k', label: '4K · 3840 × 2160', width: 3840, height: 2160 },
  ] },
];
export const readySize = (id: string) => READY.flatMap((g) => g.sizes).find((s) => s.id === id);

/** In inches. */
export const SHEETS = [
  { id: '4x6', label: '4 × 6 in', width: 4, height: 6 },
  { id: '5x7', label: '5 × 7 in', width: 5, height: 7 },
  { id: '8x10', label: '8 × 10 in', width: 8, height: 10 },
  { id: 'a5', label: 'A5 · 14.8 × 21 cm', width: 148 / 25.4, height: 210 / 25.4 },
  { id: 'a4', label: 'A4 · 21 × 29.7 cm', width: 210 / 25.4, height: 297 / 25.4 },
  { id: 'letter', label: 'Letter · 8.5 × 11 in', width: 8.5, height: 11 },
];
const INCH = { cm: 2.54, mm: 25.4, in: 1 } as const;
export type Unit = keyof typeof INCH;

/* ---- what is kept ---- */

export const ratioOf = (s: Shape) => { if (s === 'free') return 0; const [a, b] = s.split(':').map(Number); return a / b; };
/** The largest box of this shape, in the middle. */
export const centred = (w: number, h: number, ratio: number): Box => {
  if (!ratio) return { x: 0, y: 0, width: w, height: h };
  const width = Math.max(1, Math.round(Math.min(w, h * ratio))); const height = Math.max(1, Math.round(Math.min(h, w / ratio)));
  return { x: Math.round((w - width) / 2), y: Math.round((h - height) / 2), width, height };
};
/** The size of the picture once it is turned. */
export const frameOf = (o: Pick<Edit, 'turn'>, w: number, h: number) => (o.turn % 180 ? { width: h, height: w } : { width: w, height: h });
/** With a shape but no box of its own, the middle of the picture is kept. That is how one choice fits many pictures. */
export const keptOf = (o: Pick<Edit, 'crop' | 'shape'>, w: number, h: number): Box => o.crop ?? centred(w, h, ratioOf(o.shape));

/* ---- turning ---- */

/** Turns by a quarter or mirrors, and takes the chosen part along. */
export function turned(o: Edit, way: 'left' | 'right' | 'mirror' | 'flip', w: number, h: number): Partial<Edit> {
  const now = frameOf(o, w, h);
  const quarter = way === 'left' || way === 'right';
  const by = way === 'right' ? 90 : way === 'left' ? 270 : way === 'flip' ? 180 : 0;
  const turn = (o.turn + (o.mirror && quarter ? 360 - by : by)) % 360;
  const b = o.crop;
  const crop = !b ? null
    : way === 'right' ? { x: now.height - b.y - b.height, y: b.x, width: b.height, height: b.width }
      : way === 'left' ? { x: b.y, y: now.width - b.x - b.width, width: b.height, height: b.width }
        : way === 'mirror' ? { ...b, x: now.width - b.x - b.width } : { ...b, y: now.height - b.y - b.height };
  return quarter ? { turn, crop: o.shape === 'free' ? crop : null } : { turn, crop, mirror: !o.mirror, tilt: -o.tilt || 0 };
}

/* ---- the size ---- */

const sizes = (o: Edit) => o.how !== 'pixels' || Boolean(o.width || o.height);
function sizeOf(o: Edit & { fit: Fit }, w: number, h: number): Pick<ImageJob, 'width' | 'height' | 'fit' | 'dpi' | 'grow'> {
  if (!sizes(o)) return {};
  if (o.how === 'percent') return { width: Math.max(1, Math.round((w * Number(o.percent)) / 100)), height: Math.max(1, Math.round((h * Number(o.percent)) / 100)), fit: 'scale' };
  if (o.how === 'pixels') return { width: Number(o.width) || undefined, height: Number(o.height) || undefined, fit: o.fit, grow: !o.small };
  const dpi = Number(o.dpi);
  const ready = SHEETS.find((s) => s.id === o.sheet);
  const own = [Number(o.sheetWidth) / INCH[o.unit], Number(o.sheetHeight) / INCH[o.unit]];
  // Ready paper is turned to match the picture. A size someone typed is used the way it was typed.
  const [a, b] = ready ? (w > h ? [ready.height, ready.width] : [ready.width, ready.height]) : own;
  return { width: Math.max(1, Math.round(a * dpi)), height: Math.max(1, Math.round(b * dpi)), fit: o.fit, dpi };
}

/** What stands in the way of saving, or nothing. */
export function sizeProblem(o: Edit): string {
  if (o.how === 'pixels' && [o.width, o.height].some((v) => v && !(Number(v) >= 1 && Number.isInteger(Number(v))))) return 'Use whole numbers for the size.';
  if (o.how === 'print' && o.sheet === 'own' && !(Number(o.sheetWidth) > 0 && Number(o.sheetHeight) > 0)) return 'Type the width and the height of the print.';
  return o.limit && !(Number(o.limit) >= 1) ? 'Type the largest file size in KB.' : '';
}

/** Which of the three things were chosen. */
export const changesIn = (o: Edit): Tab[] => [
  ...(sizes(o) || o.limit || o.as !== 'same' ? ['resize' as const] : []),
  ...(o.crop || o.shape !== 'free' ? ['crop' as const] : []),
  ...(o.turn || o.mirror || o.tilt ? ['rotate' as const] : []),
];
const MISSING: Record<Tab, string> = { resize: 'Type a width or a height first.', crop: 'Choose the part to keep first: drag a corner, or pick a shape.', rotate: 'Choose which way to turn it first.' };
export const editProblem = (o: Edit) => sizeProblem(o) || (changesIn(o).length ? '' : MISSING[o.tab]);

export const editJob = (o: Edit, w: number, h: number): Omit<ImageJob, 'type'> => {
  const frame = frameOf(o, w, h);
  const crop = keptOf(o, frame.width, frame.height);
  return { turn: o.turn, mirror: o.mirror, tilt: o.tilt, crop, ...sizeOf(o, crop.width, crop.height), limit: Number(o.limit) * 1024 || undefined };
};
/** What a picture of this size becomes. */
export const editPlan = (o: Edit, w: number, h: number) => { const job = editJob(o, w, h); return { ...plan(job.crop!.width, job.crop!.height, job), from: job.crop!, dpi: job.dpi }; };
/** Noticeably larger than what is there, so it will look soft. */
export const isStretched = (p: ReturnType<typeof editPlan>) => (p.into ?? p).width > p.crop.width * 1.05 || (p.into ?? p).height > p.crop.height * 1.05;
