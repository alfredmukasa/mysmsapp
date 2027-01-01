/** Finds what lies on top of the cells of a sheet, such as logos and charts, and where each one is. */
import type JSZip from 'jszip';
import type { Drawing, Look } from './book';
import { drawnColour, readChart, type Cells } from './chart';
import { usable, type Picture } from './picture';
import { all, kids, linksOf, one, partOf } from './unzip';

const EMU = 9525; // of these in a pixel
const attr = (e: Element | undefined, name: string) => (e ? [...e.attributes].find((a) => a.localName === name)?.value : undefined);
const num = (v: string | null | undefined) => Number(v ?? 0) || 0;
type Box = { x: number; y: number; width: number; height: number };

/** Where rows and columns are on the sheet, in pixels. Hidden ones take up no room. */
export type Ruler = { left: (col: number) => number; top: (row: number) => number };
export function ruler(width: (col: number) => number, height: (row: number) => number): Ruler {
  const sums = (size: (i: number) => number) => { const at = [0]; return (i: number) => { const to = Math.min(i, 1_048_576); for (let n = at.length; n <= to; n += 1) at[n] = at[n - 1] + size(n - 1); return at[Math.max(0, to)]; }; };
  return { left: sums(width), top: sums(height) };
}
const cellAt = (edge: (i: number) => number, px: number) => { let i = 0; while (i < 100_000 && edge(i + 1) <= px + 0.01) i += 1; return i; };

const mediaOf = (zip: JSZip, cache: Map<string, Promise<Uint8Array | null>>) => (part: string) => {
  if (!cache.has(part)) cache.set(part, zip.file(part)?.async('uint8array') ?? Promise.resolve(null));
  return cache.get(part)!;
};
export type Shelf = Map<string, Promise<Uint8Array | null>>;

/** A picture by its address in the file. Never fetches one that is kept on another computer. */
export async function pictureAt(zip: JSZip, shelf: Shelf, link: { target: string; outside: boolean } | undefined, how: Parameters<typeof usable>[1] = {}): Promise<Picture> {
  if (link?.outside) throw new Error('the file only holds a link to it, and we never fetch pictures from other computers');
  const data = link && await mediaOf(zip, shelf)(link.target);
  if (!data?.length) throw new Error('the picture itself is missing from the file');
  return usable(data, how);
}

export async function readDrawings(zip: JSZip, part: string, { left, top }: Ruler, theme: Record<string, string>, cells: Cells, shelf: Shelf): Promise<Drawing[]> {
  const links = await linksOf(zip, part); const xml = await partOf(zip, part); const out: Drawing[] = [];
  const at = (b: Box) => { const [col, row] = [cellAt(left, b.x), cellAt(top, b.y)]; return { col, row, dx: b.x - left(col), dy: b.y - top(row), width: b.width, height: b.height }; };
  if (!xml) {
    // The list of what is on the sheet is there, but not where.
    for (const l of links.values()) if (l.type === 'image' || /chart/i.test(l.type)) out.push({ ...at({ x: 0, y: 0, width: 0, height: 0 }), kind: l.type === 'image' ? 'picture' : 'chart', name: '', alt: '', part: l.target, problem: 'the file doesn’t say where it goes' });
    return out;
  }
  const corner = (e: Element | undefined): { x: number; y: number } => {
    const get = (n: string) => num(kids(e, n)[0]?.textContent); const [c, r] = [get('col'), get('row')];
    return { x: Math.min(left(c) + get('colOff') / EMU, left(c + 1)), y: Math.min(top(r) + get('rowOff') / EMU, top(r + 1)) };
  };
  const read = async (e: Element, box: Box) => {
    const about = one(e, 'cNvPr'); if (/^(1|true)$/.test(about?.getAttribute('hidden') ?? '')) return;
    const base = { ...at(box), name: about?.getAttribute('name') ?? '', alt: about?.getAttribute('descr') || about?.getAttribute('title') || '', part };
    const problem = (err: unknown) => (err instanceof Error ? err.message : 'it can’t be read');
    if (e.localName === 'pic') {
      const blip = one(e, 'blip'); const link = links.get(attr(blip, 'embed') ?? '') ?? (attr(blip, 'link') ? { target: '', outside: true, type: 'image' } : undefined);
      const src = one(e, 'srcRect'); const cut = (n: string) => num(src?.getAttribute(n)) / 100000;
      const crop = src && ['l', 't', 'r', 'b'].some((n) => cut(n)) ? { left: cut('l'), top: cut('t'), right: cut('r'), bottom: cut('b') } : undefined;
      const form = one(kids(e, 'spPr')[0], 'xfrm'); const on = (n: string) => /^(1|true)$/.test(form?.getAttribute(n) ?? '');
      try { out.push({ ...base, kind: 'picture', part: link?.target || part, picture: await pictureAt(zip, shelf, link, { turn: num(form?.getAttribute('rot')) / 60000, flipX: on('flipH'), flipY: on('flipV'), crop }) }); }
      catch (err) { out.push({ ...base, kind: 'picture', part: link?.target || part, problem: problem(err) }); }
    } else if (e.localName === 'graphicFrame') {
      const ref = one(e, 'chart'); const link = links.get(attr(ref, 'id') ?? '');
      if (!ref) { out.push({ ...base, kind: 'other', problem: 'a diagram or control, which we can’t convert' }); return; }
      const file = link && !link.outside && /chart$/.test(link.type) ? await partOf(zip, link.target) : null;
      try { if (!file || link?.type !== 'chart') throw new Error(link ? 'a newer kind of chart' : 'a chart that is missing from the file'); out.push({ ...base, kind: 'chart', part: link.target, chart: await readChart(file, theme, cells) }); }
      catch (err) { out.push({ ...base, kind: 'chart', part: link?.target ?? part, problem: problem(err) }); }
    } else if (e.localName === 'sp') {
      const body = kids(e, 'txBody')[0]; const lines = kids(body, 'p').map((p) => all(p, 't').map((t) => t.textContent ?? '').join(''));
      const run = one(body, 'rPr'); const props = kids(e, 'spPr')[0]; const line = kids(kids(props, 'ln')[0], 'solidFill')[0]; const side = one(body, 'pPr')?.getAttribute('algn');
      const look: Look = { size: num(run?.getAttribute('sz')) / 100 || 11, bold: run?.getAttribute('b') === '1' || undefined, italic: run?.getAttribute('i') === '1' || undefined, colour: drawnColour(kids(run, 'solidFill')[0], theme), fill: drawnColour(kids(props, 'solidFill')[0], theme), align: side === 'ctr' ? 'center' : side === 'r' ? 'right' : undefined, wrap: true };
      const edge = drawnColour(line, theme); if (edge) look.edges = { top: `1px solid #${edge}`, right: `1px solid #${edge}`, bottom: `1px solid #${edge}`, left: `1px solid #${edge}` };
      if (lines.some((l) => l.trim())) out.push({ ...base, kind: 'words', words: { lines, look } });
      else out.push({ ...base, kind: 'other', problem: 'a drawn shape' });
    } else if (e.localName === 'cxnSp') out.push({ ...base, kind: 'other', problem: 'a drawn line or arrow' });
    else if (e.localName === 'grpSp') {
      // The parts of a group are measured inside the group.
      const form = one(kids(e, 'grpSpPr')[0], 'xfrm'); const pair = (n: string, a: string, b: string) => { const k = kids(form, n)[0]; return [num(k?.getAttribute(a)), num(k?.getAttribute(b))]; };
      const [ox, oy] = pair('chOff', 'x', 'y'); const [w, h] = pair('chExt', 'cx', 'cy');
      for (const child of things(e)) {
        const own = one(kids(child, child.localName === 'grpSp' ? 'grpSpPr' : 'spPr')[0] ?? child, 'xfrm'); const off = kids(own, 'off')[0]; const ext = kids(own, 'ext')[0];
        const sx = w ? box.width / w : 1 / EMU; const sy = h ? box.height / h : 1 / EMU;
        await read(child, own && off && ext ? { x: box.x + (num(off.getAttribute('x')) - ox) * sx, y: box.y + (num(off.getAttribute('y')) - oy) * sy, width: num(ext.getAttribute('cx')) * sx, height: num(ext.getAttribute('cy')) * sy } : box);
      }
    }
  };
  const things = (e: Element): Element[] => [...e.children].flatMap((c) => (c.localName === 'AlternateContent' ? things(kids(c, 'Choice')[0] ?? kids(c, 'Fallback')[0] ?? c) : /^(pic|graphicFrame|sp|cxnSp|grpSp)$/.test(c.localName) ? [c] : []));
  const anchors = (e: Element): Element[] => [...e.children].flatMap((c) => (c.localName === 'AlternateContent' ? anchors(kids(c, 'Choice')[0] ?? kids(c, 'Fallback')[0] ?? c) : /Anchor$/.test(c.localName) ? [c] : []));
  for (const a of anchors(xml.documentElement)) {
    const ext = kids(a, 'ext')[0]; const size = { width: num(ext?.getAttribute('cx')) / EMU, height: num(ext?.getAttribute('cy')) / EMU };
    let box: Box;
    if (a.localName === 'absoluteAnchor') { const p = kids(a, 'pos')[0]; box = { x: num(p?.getAttribute('x')) / EMU, y: num(p?.getAttribute('y')) / EMU, ...size }; }
    else {
      const from = corner(kids(a, 'from')[0]); const end = kids(a, 'to')[0];
      if (end) { const to = corner(end); box = { ...from, width: Math.max(1, to.x - from.x), height: Math.max(1, to.y - from.y) }; } else box = { ...from, ...size };
    }
    for (const thing of things(a)) await read(thing, box);
  }
  return out;
}

/** Pictures placed inside a cell, which newer versions of Excel keep in a place of their own. Gives the picture for the number in the cell. */
export async function cellPictures(zip: JSZip, main: string, shelf: Shelf): Promise<(mark: number) => Promise<{ picture?: Picture; part: string; alt: string; problem?: string }>> {
  const dir = main.replace(/[^/]+$/, ''); const meta = await partOf(zip, `${dir}metadata.xml`);
  const values = await partOf(zip, `${dir}richData/rdrichvalue.xml`); const relPart = `${dir}richData/richValueRel.xml`; const rels = await partOf(zip, relPart); const links = rels ? await linksOf(zip, relPart) : new Map();
  const shapes = await partOf(zip, `${dir}richData/rdrichvaluestructure.xml`);
  return async (mark) => {
    try {
      const bk = kids(one(meta, 'valueMetadata'), 'bk')[mark - 1]; const index = num(kids(bk, 'rc')[0]?.getAttribute('v'));
      const future = all(meta, 'futureMetadata').find((f) => f.getAttribute('name') === 'XLRICHVALUE'); const rich = num(all(kids(future, 'bk')[index], 'rvb')[0]?.getAttribute('i'));
      const value = all(values, 'rv')[rich]; const fields = all(all(shapes, 's')[num(value?.getAttribute('s'))], 'k').map((k) => k.getAttribute('n')); const own = kids(value, 'v').map((v) => v.textContent ?? '');
      const at = Math.max(0, fields.indexOf('_rvRel:LocalImageIdentifier')); const alt = own[fields.indexOf('Text')] ?? '';
      const link = links.get(attr(all(rels, 'rel')[num(own[at])], 'id') ?? '');
      if (!value || !link) throw new Error('the picture itself is missing from the file');
      return { picture: await pictureAt(zip, shelf, link), part: link.target, alt };
    } catch (err) { return { part: relPart, alt: '', problem: err instanceof Error ? err.message : 'it can’t be read' }; }
  };
}
