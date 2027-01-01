/** Takes finished files apart to see what is really in them, without using any of the app's own code. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import type { Input } from './made';

const MIME: Record<string, string> = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf', png: 'image/png' };
export const sample = (name: string): Input => ({ name, mimeType: MIME[name.split('.').pop()!], buffer: fs.readFileSync(path.join(import.meta.dirname, 'fixtures/conversion', name)) });

export type Drawing = { name: string; alt: string; target: string; bytes: number; width: number; height: number; floating: boolean };
export type Docx = { xml: string; text: string; drawings: Drawing[]; tables: string[][][]; fills: string[][][]; files: string[]; zip: JSZip };

const un = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const said = (xml: string) => un([...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join(''));

/** The outermost pieces with this name, so a table inside a table stays with its own. */
export function pieces(xml: string, tag: string): string[] {
  const out: string[] = []; let depth = 0; let from = 0;
  for (const m of xml.matchAll(new RegExp(`<(/?)${tag}(?=[ >/])[^>]*?(/?)>`, 'g'))) {
    if (m[2]) { if (!depth) out.push(m[0]); continue; }
    if (!m[1]) { if (!depth) from = m.index; depth += 1; } else { depth -= 1; if (!depth) out.push(xml.slice(from, m.index + m[0].length)); }
  }
  return out;
}

/** What a Word file holds: its words, its tables, and each picture that is really shown, followed to its bytes. */
export async function openDocx(data: Buffer): Promise<Docx> {
  const zip = await JSZip.loadAsync(data);
  const xml = await zip.file('word/document.xml')!.async('string');
  const rels = new Map([...(await zip.file('word/_rels/document.xml.rels')!.async('string')).matchAll(/<Relationship [^>]*>/g)].map(([r]) => [/ Id="([^"]*)"/.exec(r)![1], / Target="([^"]*)"/.exec(r)![1]]));
  const drawings: Drawing[] = [];
  for (const d of pieces(xml, 'w:drawing')) {
    const id = /<a:blip [^>]*r:embed="([^"]*)"/.exec(d)?.[1]; const target = id ? rels.get(id) ?? '' : '';
    const ext = /<wp:extent cx="(\d+)" cy="(\d+)"/.exec(d); const pr = /<wp:docPr [^>]*>/.exec(d)?.[0] ?? '';
    drawings.push({ name: un(/ name="([^"]*)"/.exec(pr)?.[1] ?? ''), alt: un(/ descr="([^"]*)"/.exec(pr)?.[1] ?? ''), target, bytes: target ? (await zip.file(path.posix.join('word', target))?.async('uint8array'))?.length ?? 0 : 0, width: Number(ext?.[1]) / 9525, height: Number(ext?.[2]) / 9525, floating: d.includes('<wp:anchor') });
  }
  const all: string[] = [];
  const find = (from: string) => { for (const t of pieces(from, 'w:tbl')) { all.push(t); find(t.slice(6, -8)); } };
  find(xml);
  const cells = all.map((t) => pieces(t, 'w:tr').map((r) => pieces(r, 'w:tc')));
  return {
    xml, text: said(xml), drawings, zip, files: Object.keys(zip.files),
    tables: cells.map((t) => t.map((r) => r.map(said))),
    fills: cells.map((t) => t.map((r) => r.map((c) => /<w:tcPr>.*?<w:shd [^>]*w:fill="([0-9A-Fa-f]{6})"/s.exec(c)?.[1].toUpperCase() ?? ''))),
  };
}

/* ---- an independent look at the finished file ---- */

const OFFICE = ['/opt/homebrew/bin/soffice', '/usr/bin/soffice', '/Applications/LibreOffice.app/Contents/MacOS/soffice'].find((f) => fs.existsSync(f));
export const hasOffice = Boolean(OFFICE);
/** The same file as LibreOffice lays it out, as a PDF. */
export function asOfficeSees(name: string, data: Buffer): Buffer {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'see-'));
  try {
    fs.writeFileSync(path.join(dir, name), data);
    execFileSync(OFFICE!, [`-env:UserInstallation=file://${dir}/profile`, '--headless', '--convert-to', 'pdf', '--outdir', dir, path.join(dir, name)], { stdio: 'ignore', timeout: 90_000 });
    return fs.readFileSync(path.join(dir, name.replace(/\.\w+$/, '.pdf')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
