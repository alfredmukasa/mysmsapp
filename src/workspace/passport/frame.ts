/** From where the head is in a photo to the part of it a country wants. Nothing is ever added around a photo. */
import type { Box } from '../images';
import { RULES, headShare, shapeOf, type Rule } from './rules';

/** The middle of the head, its top and the chin, in pixels of the photo once it is turned. */
export type Head = { x: number; top: number; chin: number };
export type Size = { width: number; height: number };
export type Paper = 'none' | '4x6' | 'a4' | 'letter';
export type Passport = {
  country: string;
  /** A rule from the list, or “own”. */
  place: string;
  /** Where someone put the head by hand. Null: where the face was found. */
  head: Head | null;
  /** The photo the head was marked on. */
  photo: Size | null;
  /** Clockwise, in quarters. Null: so that the face is upright. */
  turn: number | null;
  ownWidth: string; ownHeight: string; ownUnit: 'mm' | 'in' | 'px'; ownLimit: string;
  sheetFor: Paper; copies: string;
};
export const startPassport: Passport = { country: '', place: '', head: null, photo: null, turn: null, ownWidth: '', ownHeight: '', ownUnit: 'mm', ownLimit: '', sheetFor: 'none', copies: '' };

export function ruleFor(o: Passport): Rule | undefined {
  if (o.place !== 'own') return RULES.find((r) => r.id === o.place);
  const [w, h] = [Number(o.ownWidth), Number(o.ownHeight)];
  if (!(w > 0 && h > 0)) return undefined;
  const inPixels = o.ownUnit === 'px';
  const mm = (v: number) => Number((o.ownUnit === 'in' ? v * 25.4 : v).toFixed(2));
  return {
    id: 'own', country: '', label: 'My own size', way: 'make', back: '', url: '', seen: 'page',
    ...(inPixels ? { px: { min: [Math.round(w), Math.round(h)], max: [Math.round(w), Math.round(h)] } } : { mm: [mm(w), mm(h)] }),
    ...(Number(o.ownLimit) >= 1 ? { kb: [0, Number(o.ownLimit)] } : {}),
  };
}

const AIM = (r: Rule) => (shapeOf(r) > 0.9 ? 0.3 : 0.38); // how much of the free height is above the head
const LOOSE = 1.01; // a hand-placed mark is never exact to the pixel

/** The part to keep, or where the photo has too little room. */
export function frameFor(rule: Rule, head: Head, photo: Size): { frame: Box; room: string } {
  const tall = head.chin - head.top;
  const [low, high] = headShare(rule);
  let first: Box | undefined;
  let lack: string[] = [];
  // Start in the middle of what is allowed. A larger head needs less room around it, so that is tried next.
  for (let i = 0; i <= 10; i += 1) {
    const height = tall / ((low + high) / 2 + ((high - low) / 2) * 0.96 * (i / 10));
    const width = height * shapeOf(rule);
    const spare = height - tall;
    const slack = height * (LOOSE - 1);
    const x = head.x - width / 2;
    const aim = head.top - spare * AIM(rule);
    first ??= { x, y: aim, width, height };
    // The head may sit a little higher or lower than the best place when the photo ends there.
    const [highest, lowest] = [head.top - spare * 0.55, head.top - spare * 0.2];
    lack = [
      ...(lowest < -slack ? ['above the head'] : []),
      ...(x < -slack || x + width > photo.width + slack ? ['beside the face'] : []),
      ...(photo.height - height < Math.max(highest, 0) - slack ? ['below the chin'] : []),
    ];
    if (!lack.length) {
      const fit = Math.min(1, photo.width / width, photo.height / height);
      const [w, h] = [width * fit, height * fit];
      return { frame: { width: w, height: h, x: clamp(x, 0, photo.width - w), y: clamp(clamp(aim, highest, lowest), 0, photo.height - h) }, room: '' };
    }
  }
  return { frame: first!, room: `Not enough room ${lack.join(' and ')}. Step back and take it again.` };
}
const clamp = (v: number, low: number, high: number) => Math.min(Math.max(v, low), Math.max(low, high));

/** The pixels of the finished file. It is never made larger than what the camera saw. */
export function sizeFor(rule: Rule, frame: Size): Size & { short: string; soft: string; dpi?: number } {
  const shape = shapeOf(rule);
  const have = frame.width * LOOSE;
  const done = (width: number, height: number, short = '', soft = '') => ({ width: Math.round(width), height: Math.round(height), short, soft, dpi: rule.mm ? Math.round(width / (rule.mm[0] / 25.4)) : undefined });
  if (rule.px) {
    const { min, max } = rule.px;
    const least = Math.max(min[0], Math.ceil(min[1] * shape));
    const short = have < least ? `Too few pixels: ${Math.round(frame.width)} × ${Math.round(frame.height)}, and they want ${min.join(' × ')}. Use a larger photo.` : '';
    if (max && min[0] === max[0]) return done(min[0], min[1], short);
    const most = max ? Math.min(max[0], Math.floor(max[1] * shape)) : 3000;
    const width = Math.min(Math.max(frame.width, least), most);
    return done(width, Math.max(min[1], width / shape), short);
  }
  if (rule.mm) {
    const per = (dpi: number) => (rule.mm![0] / 25.4) * dpi;
    const need = rule.dpi ?? 300;
    const width = Math.min(frame.width, per(Math.max(600, need)));
    return done(width, width / shape,
      have < per(need / 2) ? 'Too few pixels to print well. Use a larger photo.' : '',
      have < per(need) ? 'It may look soft on paper. A larger photo is better.' : '');
  }
  const width = Math.min(frame.width, 1200);
  return done(width, width / shape, have < 300 ? 'Too few pixels. Use a larger photo.' : '');
}

/** What stands in the way, or nothing. */
export function passportProblem(o: Passport): string {
  if (!o.place) return 'Choose the country first.';
  const rule = ruleFor(o);
  if (!rule) return 'Type the width and the height of the photo.';
  if (rule.way === 'office') return `There is nothing to make: ${rule.notes![0].replace(/^./, (c) => c.toLowerCase())}`;
  if (rule.way !== 'make') return '';
  if (!o.head || !o.photo) return 'No face found.';
  const { frame, room } = frameFor(rule, o.head, o.photo);
  return room || sizeFor(rule, frame).short;
}

/* ---- the sheet to print ---- */

/** In mm, the short side first. */
export const PAPERS = { '4x6': [101.6, 152.4], a4: [210, 297], letter: [215.9, 279.4] } as const;
const GAP = 3;
/** The room that the line to measure takes, with its words. */
const LINE = 7;
/** Where every copy goes, in mm from the top left, and where the line to check the print size fits. */
export function layout(paper: Exclude<Paper, 'none'>, [w, h]: [number, number], want = Infinity) {
  const edge = paper === '4x6' ? 4 : 8; // shops trim a little off the edges of a 4 × 6
  const [a, b] = PAPERS[paper];
  const ways = [[a, b], [b, a]].map(([width, height]) => {
    const cols = Math.max(0, Math.floor((width - edge * 2 + GAP) / (w + GAP)));
    const rows = Math.max(0, Math.floor((height - edge * 2 + GAP) / (h + GAP)));
    return { width, height, cols, rows, count: cols * rows };
  });
  const best = ways[1].count > ways[0].count ? ways[1] : ways[0];
  const count = Math.min(best.count, want);
  const wide = Math.min(count, best.cols) * (w + GAP) - GAP;
  const tall = Math.ceil(count / (best.cols || 1)) * (h + GAP) - GAP;
  const [right, below] = [best.width - wide, best.height - tall]; // the paper that is left
  const line = below - edge >= 11 ? 'below' : right - edge >= 11 ? 'right' : '';
  // In the middle of the paper, together with the line.
  const x = Math.max(edge, (right - (line === 'right' ? LINE : 0)) / 2);
  const y = Math.max(edge, (below - (line === 'below' ? LINE : 0)) / 2);
  const spots = Array.from({ length: count }, (_, i) => ({ x: x + (i % best.cols) * (w + GAP), y: y + Math.floor(i / best.cols) * (h + GAP) }));
  const ruler = line === 'below' ? { x, y: y + tall + 3.4, down: false } : line === 'right' ? { x: x + wide + 3.4, y, down: true } : null;
  return { width: best.width, height: best.height, spots, ruler, most: best.count };
}
