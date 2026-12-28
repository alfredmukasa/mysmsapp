/** Email to PDF, Word or text. */
import { FontShelf } from '../pdf/fonts';
import { openStage } from '../pdf/paper';
import { print, settle } from '../pdf/print';
import { MARGIN, PAPER, type PaperName } from '../paperSize';
import { linesOf, mailPage, tidy, writeMarks, type Page } from './mailPage';
import { readMail, type Mail, type MailFile } from './readMail';

const PROGRAMS = /\.(exe|msi|msp|msix|appx|scr|com|cpl|bat|cmd|ps1|psm1|vbs?|vbe|jse?|wsf|wsh|hta|jar|lnk|reg|dll|sys|pif|iso|img|vhdx?|apk|dmg|pkg|app|command|sh|xll|one|url|chm|scf|inf|gadget)$/i;

/** Puts the email on a page off the screen, so it can be measured. */
async function lay<T>(mail: Mail, paper: PaperName, work: (page: Page, stage: HTMLElement, width: number) => Promise<T>): Promise<T> {
  const width = PAPER[paper][0] - 2 * MARGIN;
  const page = mailPage(mail, width);
  const { shadow, stage, close } = openStage('position:relative;color:#000;width:20000px');
  shadow.adoptedStyleSheets = [page.sheet];
  shadow.append(stage); stage.append(page.el);
  try {
    await Promise.all([...stage.querySelectorAll('img')].map((i) => i.decode().catch(() => {})));
    tidy(page, width);
    return await work(page, stage, width);
  } finally { close(); }
}

/** The attachments as files to save. Programs are never handed out. */
export function safeFiles(files: MailFile[]): { files: File[]; notes: string[] } {
  const bad = files.filter((f) => PROGRAMS.test(f.name.trim().replace(/[. ]+$/, '')) || (f.data[0] === 0x4d && f.data[1] === 0x5a));
  const used = new Set<string>();
  const nameOf = (name: string) => { const m = /^(.*?)(\.[^.]+)?$/.exec(name)!; let n = name; for (let i = 2; used.has(n.toLowerCase()); i += 1) n = `${m[1]} (${i})${m[2] ?? ''}`; used.add(n.toLowerCase()); return n; };
  return {
    files: files.filter((f) => !bad.includes(f)).map((f) => new File([f.data as BlobPart], nameOf(f.name), { type: /html|svg|xml/i.test(f.type) ? 'application/octet-stream' : f.type })),
    notes: bad.length ? [`${bad.map((f) => f.name).join(', ')} ${bad.length === 1 ? 'is a program' : 'are programs'} and could harm a computer, so ${bad.length === 1 ? 'it was' : 'they were'} left out.`] : [],
  };
}

export type Attached = 'beside' | 'end' | 'list';
export type Made = { bytes: Uint8Array; pages: number; files: File[]; notes: string[] };

async function pagesOf(file: File, paper: PaperName, depth: number): Promise<{ bytes: BlobPart; notes: string[] } | null> {
  const n = file.name.toLowerCase();
  if (n.endsWith('.pdf')) return { bytes: await file.arrayBuffer(), notes: [] };
  if (/\.(png|jpe?g|jfif|gif|webp|bmp|tiff?|heic|heif)$/.test(n)) { const { picturesToPdf } = await import('../pdf/fromPictures'); return { bytes: (await picturesToPdf([file], { paper, margin: 24 })).bytes as BlobPart, notes: [] }; }
  if (n.endsWith('.docx')) { const { wordToPdf } = await import('../pdf/wordToPdf'); const { bytes, notes } = await wordToPdf(file); return { bytes: bytes as BlobPart, notes }; }
  if (/\.(xlsx|xlsm|xltx|csv|tsv)$/.test(n)) { const [{ readBook }, { bookToPdf }] = await Promise.all([import('./readBook'), import('./bookToPdf')]); const { bytes, notes } = await bookToPdf(await readBook(file), { paper, lines: 'light', title: file.name }); return { bytes: bytes as BlobPart, notes }; }
  if (/\.(eml|msg)$/.test(n) && depth < 3) { const made = await mailToPdf(await readMail(file), { paper, attached: 'end', title: file.name }, undefined, depth + 1); return { bytes: made.bytes as BlobPart, notes: [...made.notes, ...made.files.map((f) => `${f.name}, inside it, could not be added.`)] }; }
  return null;
}

export async function mailToPdf(mail: Mail, { paper, attached, title }: { paper: PaperName; attached: Attached; title: string }, onProgress?: (pct: number) => void, depth = 0): Promise<Made> {
  onProgress?.(8);
  const made = await lay(mail, paper, async (page, stage, width) => {
    writeMarks(page.body);
    const shelf = new FontShelf();
    try {
      const { strange } = await settle(stage, shelf);
      // An email made wider than the paper is printed a little smaller, not cut off.
      const need = Math.max(page.el.scrollWidth, page.body.scrollWidth); const scale = need > width + 1 ? Math.max(0.45, width / need) : 1;
      if (scale < 1) page.el.style.width = `${width / scale}px`;
      const notes = strange ? ['Words in some alphabets, such as Arabic or Chinese, are shown as pictures, so they can’t be searched or copied.'] : [];
      if (strange > 6000) throw new Error('This email is written mostly in an alphabet our PDF fonts don’t have yet, such as Arabic, Chinese or Hindi. Choose Word or Text instead.');
      onProgress?.(35);
      return { ...(await print(stage, shelf, [{ el: page.el, scale }], { paper, title: mail.subject || title }, onProgress)), files: page.files, notes: [...page.notes, ...notes] };
    } finally { shelf.clear(); }
  });
  const { files, notes } = safeFiles(made.files);
  if (attached === 'list') return { ...made, files: [], notes: [...made.notes] };
  if (attached === 'beside' || !files.length) return { ...made, files, notes: [...made.notes, ...notes] };
  const { mergePdfs, openPdf } = await import('../pdf/core');
  const parts = [new File([made.bytes as BlobPart], 'email.pdf', { type: 'application/pdf' })]; const left: File[] = []; const more: string[] = [];
  for (const [i, f] of files.entries()) {
    try {
      const done = await pagesOf(f, paper, depth);
      if (!done) { left.push(f); continue; }
      const pdf = new File([done.bytes], `${f.name}.pdf`, { type: 'application/pdf' });
      await openPdf(pdf); // a locked or damaged one is saved beside the PDF instead
      parts.push(pdf); more.push(...done.notes.map((n) => `${f.name}: ${n}`));
    } catch { left.push(f); }
    onProgress?.(95 - Math.round((1 - (i + 1) / files.length) * 40));
  }
  if (left.length) more.push(`${left.map((f) => f.name).join(', ')} can’t be made into pages, so ${left.length === 1 ? 'it is saved' : 'they are saved'} beside the PDF.`);
  const { bytes } = parts.length > 1 ? await mergePdfs(parts) : { bytes: made.bytes };
  return { bytes, pages: parts.length > 1 ? (await openPdf(new File([bytes as BlobPart], 'all.pdf'))).getPageCount() : made.pages, files: left, notes: [...made.notes, ...notes, ...more] };
}

export async function mailToText(mail: Mail): Promise<{ text: string; files: File[]; notes: string[] }> {
  return lay(mail, 'a4', async (page) => {
    const { files, notes } = safeFiles(page.files);
    writeMarks(page.body, true);
    const words = (mail.html ? page.body.innerText : mail.text ?? '').replace(/\r\n?/g, '\n').replace(/\u00A0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return { text: `${[['Subject', mail.subject || '(no subject)'], ...linesOf(mail, page.files)].map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${words}\n`, files, notes: [...page.notes.filter((n) => !/kept on the web/.test(n)), ...notes] };
  });
}

export async function mailToWord(mail: Mail, { paper, title }: { paper: PaperName; title: string }): Promise<{ blob: Blob; files: File[]; notes: string[] }> {
  return lay(mail, paper, async (page, _stage, width) => {
    const { wordFrom } = await import('./htmlToWord');
    const { files, notes } = safeFiles(page.files);
    return { blob: await wordFrom({ title: mail.subject || title, heading: mail.subject || '(no subject)', lines: linesOf(mail, page.files), body: page.body, paper, width }), files, notes: [...page.notes, ...notes] };
  });
}
