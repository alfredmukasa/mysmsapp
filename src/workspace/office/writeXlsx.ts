/** Writes a real Excel file (.xlsx). Everything is written as a value, never as a formula, so nothing in a file can run. */
import JSZip from 'jszip';
import { columnsOf, sheetNames, trimmed, type Cell, type Edge, type Look, type Sheet } from './book';

export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
/** Some control characters are not allowed in these files at all. */
const esc = (s: string) => s.replace(/(?![\t\n\r])\p{Cc}|\p{Cs}|[\uFFFE\uFFFF]/gu, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const letterOf = (col: number) => { let s = ''; for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

/** Styles are kept once in a list, and cells point to them. */
class Styles {
  private fonts = ['<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>'];
  private fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  private borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  private formats: string[] = [];
  private xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  private known = new Map<string, number>();
  private place(list: string[], xml: string) { const i = list.indexOf(xml); return i < 0 ? list.push(xml) - 1 : i; }

  of(cell: Cell): number {
    const look: Look = cell.look ?? {};
    const key = JSON.stringify([cell.format, look, Boolean(cell.link)]);
    const hit = this.known.get(key);
    if (hit !== undefined) return hit;
    const { bold, italic, strike, size = 11, font = 'Calibri', fill, edges, align, high, wrap } = look;
    const underline = look.underline || cell.link; const colour = look.colour ?? (cell.link ? '0563C1' : undefined);
    const f = this.place(this.fonts, `<font>${bold ? '<b/>' : ''}${italic ? '<i/>' : ''}${strike ? '<strike/>' : ''}${underline ? '<u/>' : ''}<sz val="${size}"/>${colour ? `<color rgb="FF${colour}"/>` : ''}<name val="${esc(font)}"/></font>`);
    const b = this.place(this.fills, fill ? `<fill><patternFill patternType="solid"><fgColor rgb="FF${fill}"/><bgColor indexed="64"/></patternFill></fill>` : this.fills[0]);
    const side = (e: Edge) => { const m = /#?([0-9a-f]{6})/i.exec(edges?.[e] ?? ''); return edges?.[e] ? `<${e} style="thin"><color rgb="FF${(m?.[1] ?? '000000').toUpperCase()}"/></${e}>` : `<${e}/>`; };
    const e = this.place(this.borders, `<border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border>`);
    const n = cell.format && cell.format !== 'General' ? 164 + this.place(this.formats, cell.format) : 0;
    const inner = [align && `horizontal="${align}"`, high && `vertical="${high === 'middle' ? 'center' : high}"`, wrap && 'wrapText="1"'].filter(Boolean).join(' ');
    const xf = this.xfs.push(`<xf numFmtId="${n}" fontId="${f}" fillId="${b}" borderId="${e}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${inner ? ` applyAlignment="1"><alignment ${inner}/></xf>` : '/>'}`) - 1;
    this.known.set(key, xf);
    return xf;
  }
  xml() {
    const list = (tag: string, items: string[]) => `<${tag} count="${items.length}">${items.join('')}</${tag}>`;
    return `${HEAD}<styleSheet xmlns="${NS}">${this.formats.length ? list('numFmts', this.formats.map((c, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(c)}"/>`)) : ''}${list('fonts', this.fonts)}${list('fills', this.fills)}${list('borders', this.borders)}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${list('cellXfs', this.xfs)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  }
}

/** Wide enough for what is in the column, but never so wide that the next one is off the screen. */
function charsWide(sheet: Sheet, col: number) {
  const own = sheet.widths?.[col];
  const joined = new Set((sheet.spans ?? []).filter((s) => s.cols > 1).map((s) => `${s.row},${s.col}`));
  let most = 0;
  sheet.rows.forEach((r, i) => { const t = r[col]?.text; if (t && !joined.has(`${i},${col}`)) for (const line of t.split('\n')) most = Math.max(most, line.length * (r[col]!.look?.bold ? 1.12 : 1)); });
  return Math.min(60, Math.max(own ? own / 7.2 : 9, r2(most + 2)));
}
const r2 = (n: number) => Math.round(n * 100) / 100;

const LONGEST = 32_767;
export async function writeXlsx(sheets: Sheet[]): Promise<{ blob: Blob; notes: string[] }> {
  const notes: string[] = [];
  const styles = new Styles();
  const names = sheetNames(sheets.map((s) => s.name));
  const zip = new JSZip();
  let cut = false;
  sheets.map(trimmed).forEach((sheet, n) => {
    if (sheet.rows.length > 1_048_576 || columnsOf(sheet) > 16_384) throw new Error('This has more rows or columns than an Excel sheet can hold.');
    const links: string[] = []; const linked: string[] = [];
    const rows = sheet.rows.map((r, i) => {
      const cells = r.map((c, j) => {
        if (!c) return '';
        const at = `${letterOf(j)}${i + 1}`;
        const s = styles.of(c.text.includes('\n') ? { ...c, look: { ...c.look, wrap: true } } : c);
        if (c.link) { linked.push(c.link); links.push(`<hyperlink ref="${at}" r:id="rId${linked.length}"/>`); }
        if (c.number !== undefined) return `<c r="${at}" s="${s}"><v>${c.number}</v></c>`;
        if (c.bool !== undefined) return `<c r="${at}" s="${s}" t="b"><v>${c.bool ? 1 : 0}</v></c>`;
        if (!c.text) return s ? `<c r="${at}" s="${s}"/>` : '';
        if (c.text.length > LONGEST) cut = true;
        return `<c r="${at}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(c.text.slice(0, LONGEST))}</t></is></c>`;
      }).join('');
      return cells ? `<row r="${i + 1}">${cells}</row>` : '';
    }).join('');
    const wide = columnsOf(sheet);
    const cols = wide ? `<cols>${Array.from({ length: wide }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${r2(charsWide(sheet, i))}" customWidth="1"/>`).join('')}</cols>` : '';
    const view = `<sheetViews><sheetView workbookViewId="0"${n ? '' : ' tabSelected="1"'}>${sheet.head ? `<pane ySplit="${sheet.head}" topLeftCell="A${sheet.head + 1}" activePane="bottomLeft" state="frozen"/>` : ''}</sheetView></sheetViews>`;
    const spans = (sheet.spans ?? []).filter((s) => s.rows * s.cols > 1).map((s) => `<mergeCell ref="${letterOf(s.col)}${s.row + 1}:${letterOf(s.col + s.cols - 1)}${s.row + s.rows}"/>`);
    zip.file(`xl/worksheets/sheet${n + 1}.xml`, `${HEAD}<worksheet xmlns="${NS}" xmlns:r="${REL}">${view}<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rows}</sheetData>${spans.length ? `<mergeCells count="${spans.length}">${spans.join('')}</mergeCells>` : ''}${links.length ? `<hyperlinks>${links.join('')}</hyperlinks>` : ''}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="${wide > 6 ? 'landscape' : 'portrait'}"/></worksheet>`);
    if (linked.length) zip.file(`xl/worksheets/_rels/sheet${n + 1}.xml.rels`, `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${linked.map((l, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/hyperlink" Target="${esc(l)}" TargetMode="External"/>`).join('')}</Relationships>`);
  });
  zip.file('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${XLSX}.main+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`);
  zip.file('_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml', `${HEAD}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>${names.map((name, i) => `<sheet name="${esc(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/styles.xml', styles.xml());
  if (cut) notes.push('A cell held more text than Excel allows (32,767 letters), so its end was cut off.');
  return { blob: await zip.generateAsync({ type: 'blob', mimeType: XLSX, compression: 'DEFLATE' }), notes };
}
