/** Puts the pictures and charts of a Word file where Word puts them: beside the words, over them, or between them. */
import type JSZip from 'jszip';
import { paintChart, readChart, type Chart } from '../office/chart';
import { all, kids, linksOf, one, partOf } from '../office/unzip';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const EMU = 9525;
type Way = { from: string; offset?: number; align?: string };
type Found = { mark: string; index: number; width: number; height: number; across?: Way; down?: Way; wrap: string; gap: [number, number]; crop?: number[]; chart?: Chart };
const num = (v: string | null | undefined) => Number(v ?? 0) || 0;

/** Marks each drawing in the file, so it can be found again on the laid-out page. */
export async function markDrawings(zip: JSZip): Promise<{ found: Found[]; lost: number }> {
  const found: Found[] = []; let lost = 0; let count = 0;
  const scheme = one(await partOf(zip, 'word/theme/theme1.xml'), 'clrScheme');
  const theme = Object.fromEntries([...(scheme?.children ?? [])].map((e) => [e.localName, (e.firstElementChild?.getAttribute('lastClr') ?? e.firstElementChild?.getAttribute('val') ?? '000000').toUpperCase()]));
  for (const name of Object.keys(zip.files).filter((n) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(n))) {
    const xml = await partOf(zip, name); if (!xml) continue;
    const links = await linksOf(zip, name); let changed = false;
    for (const run of new Set(all(xml, 'drawing').map((d) => d.parentElement!).filter((r) => r.localName === 'r'))) {
      let top: Element = run; while (top.parentElement && top.parentElement.localName !== 'p') top = top.parentElement;
      if (!top.parentElement) continue;
      count += 1; const mark = `placed-${count}`;
      const sign = xml.createElementNS(W, 'w:bookmarkStart'); sign.setAttributeNS(W, 'w:id', String(900_000 + count)); sign.setAttributeNS(W, 'w:name', mark); top.before(sign); changed = true;
      for (const [index, d] of kids(run, 'drawing').entries()) {
        const box = d.firstElementChild; if (!box) continue;
        const ext = kids(box, 'extent')[0]; const way = (n: string): Way | undefined => { const p = kids(box, n)[0]; if (!p) return undefined; const off = kids(p, 'posOffset')[0]; return { from: p.getAttribute('relativeFrom') ?? 'column', offset: off ? num(off.textContent) / EMU : undefined, align: kids(p, 'align')[0]?.textContent?.trim() }; };
        const src = one(box, 'srcRect'); const crop = src ? ['t', 'r', 'b', 'l'].map((n) => num(src.getAttribute(n)) / 100000) : undefined;
        const item: Found = { mark, index, width: num(ext?.getAttribute('cx')) / EMU, height: num(ext?.getAttribute('cy')) / EMU, wrap: box.localName === 'inline' ? 'inline' : [...box.children].find((c) => c.localName.startsWith('wrap'))?.localName ?? 'wrapNone', across: way('positionH'), down: way('positionV'), gap: [num(box.getAttribute('distL')) / EMU, num(box.getAttribute('distR')) / EMU], crop: crop?.some(Boolean) ? crop : undefined };
        const ref = one(box, 'chart');
        if (ref) { const part = links.get([...ref.attributes].find((a) => a.localName === 'id')?.value ?? ''); try { const file = part && await partOf(zip, part.target); if (!file) throw new Error(); item.chart = await readChart(file, theme, async () => []); } catch { lost += 1; } }
        found.push(item);
      }
    }
    if (changed) zip.file(name, new XMLSerializer().serializeToString(xml));
  }
  return { found, lost };
}

/** Call it each time the pages have been laid out. */
export function placeDrawings(root: Element, found: Found[]) {
  for (const f of found) for (const sign of root.querySelectorAll(`[id="${f.mark}"]`)) {
    const box = [...(sign.nextElementSibling?.querySelectorAll<HTMLElement>('div') ?? [])][f.index]; if (!box) continue;
    if (f.chart) {
      const img = document.createElement('img'); img.src = paintChart(f.chart, f.width, f.height).toDataURL('image/png'); img.style.cssText = `display:block;width:${f.width}px;height:${f.height}px`;
      box.replaceChildren(img); box.style.width = `${f.width}px`; box.style.height = `${f.height}px`;
    }
    const img = box.querySelector('img');
    if (img && f.crop) {
      const [t, r, b, l] = f.crop; const [w, h] = [f.width / (1 - l - r), f.height / (1 - t - b)];
      img.style.cssText = `position:absolute;transform:none;max-width:none;left:${-l * w}px;top:${-t * h}px;width:${w}px;height:${h}px;clip-path:inset(${t * 100}% ${r * 100}% ${b * 100}% ${l * 100}%)`;
      box.style.width = `${f.width}px`; box.style.height = `${f.height}px`;
    }
    const p = box.closest('p'); const article = box.closest<HTMLElement>('article, header, footer'); const section = box.closest('section');
    if (f.wrap === 'inline' || !p || !article || !section || !f.across || !f.down) continue;
    const cell = p.closest('td'); const [page, body, own] = [section.getBoundingClientRect(), article.getBoundingClientRect(), p.getBoundingClientRect()];
    const style = cell && getComputedStyle(cell); const hold = cell && style ? { left: cell.getBoundingClientRect().left + parseFloat(style.paddingLeft), width: cell.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) } : { left: body.left, width: body.width };
    const frame = f.across.from === 'page' ? { left: page.left, width: page.width } : f.across.from === 'leftMargin' ? { left: page.left, width: body.left - page.left } : f.across.from === 'rightMargin' ? { left: body.right, width: page.right - body.right } : hold;
    const x = frame.left + (f.across.offset ?? (f.across.align === 'right' || f.across.align === 'outside' ? frame.width - f.width : f.across.align === 'center' ? (frame.width - f.width) / 2 : 0));
    // Places measured from the page are counted from the page this paragraph is on.
    const cs = getComputedStyle(section); const [padTop, padBottom] = [parseFloat(cs.paddingTop), parseFloat(cs.paddingBottom)]; const sheet = parseFloat(cs.minHeight) || page.height; const room = Math.max(100, sheet - padTop - padBottom);
    const before = article.localName === 'article' ? Math.max(0, Math.floor((own.top - body.top) / room)) * room : 0; const from = f.down.from; const pageTop = page.top + before;
    const tall = from === 'page' ? { top: pageTop, height: sheet } : from === 'margin' ? { top: pageTop + padTop, height: room } : from === 'topMargin' ? { top: pageTop, height: padTop } : from === 'bottomMargin' ? { top: pageTop + sheet - padBottom, height: padBottom } : { top: own.top, height: own.height };
    const y = tall.top + (f.down.offset ?? (f.down.align === 'bottom' ? tall.height - f.height : f.down.align === 'center' ? (tall.height - f.height) / 2 : 0));
    box.style.position = 'relative'; box.style.left = '0'; box.style.top = '0'; box.style.width = `${f.width}px`; box.style.height = `${f.height}px`;
    if (f.wrap === 'wrapNone') {
      article.style.position = 'relative'; Object.assign(box.style, { position: 'absolute', display: 'block', left: `${x - body.left}px`, top: `${y - body.top}px`, margin: '0' }); article.append(box);
    } else if (f.wrap === 'wrapTopAndBottom') Object.assign(box.style, { display: 'block', textAlign: 'left', margin: `${Math.max(0, y - own.top)}px 0 0 ${Math.max(0, x - hold.left)}px` });
    else {
      const right = x + f.width / 2 > hold.left + hold.width / 2; const spare = Math.max(0, hold.left + hold.width - x - f.width); const lead = Math.max(0, x - hold.left);
      Object.assign(box.style, { display: 'block', float: right ? 'right' : 'left', margin: right ? `${Math.max(0, y - own.top)}px ${spare}px 0 ${f.gap[0]}px` : `${Math.max(0, y - own.top)}px ${f.gap[1]}px 0 ${lead}px` });
      // At the start of the paragraph, so the words beside it begin at the same height.
      p.prepend(box);
    }
  }
}
