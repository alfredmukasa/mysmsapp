/** Puts our own laid-out pages (a spreadsheet, an email) on paper. The browser lays them out; paper.ts copies them into the PDF. */
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument } from 'pdf-lib';
import { FontShelf } from './fonts';
import { MARGIN, PAPER, type PaperName } from '../paperSize';
import { COUNT_MARK, PAGE_MARK, PT, Painter, chooseFonts, pageStarts, read, type Look } from './paper';

export type Part = {
  el: HTMLElement;
  /** Sideways. */ wide?: boolean;
  /** 0.8 prints it at 80 percent. */ scale?: number;
  /** Repeated at the top of each next page. */ head?: HTMLElement;
  /** Things that should not be cut in half, such as table rows. */ keep?: string;
};

/** Loads the matching fonts and the pictures. Call it before anything is measured. */
export async function settle(stage: Element, shelf: FontShelf): Promise<{ strange: number }> {
  const { faces, strange } = chooseFonts(stage);
  await shelf.show(faces);
  await Promise.all([...stage.querySelectorAll('img')].map((i) => i.decode().catch(() => {})));
  return { strange };
}

export async function print(stage: HTMLElement, shelf: FontShelf, parts: Part[], { paper, title }: { paper: PaperName; title: string }, onProgress?: (pct: number) => void): Promise<{ bytes: Uint8Array; pages: number }> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(title, { showInWindowTitleBar: true });
  const cache = new Map<Element, Look>();
  const foot = document.createElement('div');
  foot.style.cssText = 'position:absolute;left:0;top:0;text-align:right;color:#777;font-family:Calibri;white-space:pre';
  foot.textContent = `${PAGE_MARK} / ${COUNT_MARK}`;
  stage.append(foot);
  await shelf.show(chooseFonts(foot).faces);

  const plans = parts.flatMap(({ el, wide, scale = 1, head, keep }) => {
    const [w, h] = wide ? [PAPER[paper][1], PAPER[paper][0]] : PAPER[paper];
    const [width, height, margin] = [w / scale, h / scale, MARGIN / scale];
    const box = el.getBoundingClientRect();
    const origin = new DOMRect(box.left - margin, box.top - margin, 0, 0);
    const flow = read(el, origin, cache);
    if (keep) flow.keeps = [...el.querySelectorAll(keep)].map((k) => { const r = k.getBoundingClientRect(); return { top: r.top - origin.top, bottom: r.bottom - origin.top }; });
    const headBox = head?.getBoundingClientRect();
    // A heading that fills half the page is not repeated.
    const repeat = headBox && headBox.height < (height - 2 * margin) * 0.4 ? headBox.height : 0;
    const top = repeat ? read(head!, origin, cache) : undefined;
    const last = foot.cloneNode(true) as HTMLElement; stage.append(last);
    last.style.fontSize = `${10 / scale}px`; last.style.width = `${width - 2 * margin}px`;
    const lastBox = last.getBoundingClientRect();
    const footer = read(last, new DOMRect(lastBox.left - margin, lastBox.top, 0, 0), cache);
    const starts = pageStarts({ flow, top: margin, bottom: height - margin }, repeat);
    return starts.map((start, i) => ({ width, height, margin, scale, flow, top, repeat, headTop: headBox ? headBox.top - origin.top : 0, start, end: starts[i + 1], first: i === 0, footer }));
  });
  const painter = new Painter(doc, shelf);
  for (const [i, p] of plans.entries()) {
    const page = doc.addPage([p.width * PT, p.height * PT]);
    const both = { number: i + 1, count: plans.length };
    const under = p.margin + (p.first ? 0 : p.repeat);
    if (!p.first && p.top) await painter.paint(page, p.top, { shift: p.headTop - p.margin, from: 0, to: p.height, ...both });
    await painter.paint(page, p.flow, { shift: p.start - under, from: p.first ? 0 : under, to: p.end === undefined ? p.height : under + p.end - p.start, ...both });
    if (plans.length > 1) await painter.paint(page, p.footer, { shift: -(p.height - p.margin * 0.72), from: 0, to: p.height, ...both });
    if (p.scale !== 1) page.scale(p.scale, p.scale);
    onProgress?.(45 + Math.round(((i + 1) / plans.length) * 50));
    if (i % 5 === 4) await new Promise((r) => { setTimeout(r); }); // let the page breathe
  }
  return { bytes: await doc.save(), pages: plans.length };
}
