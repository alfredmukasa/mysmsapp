/** Makes a workbook with everything that gets lost easily: pictures with every kind of anchor, charts, rules, joined cells and print settings. */
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { XLSX } from './office';
import type { Input } from './made';

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const px = (n: number) => Math.round(n * 9525);
const file = (name: string) => fs.readFileSync(path.join(import.meta.dirname, 'fixtures/conversion', name));
type Link = [id: string, type: string, target: string, mode?: string];
const rels = (list: Link[]) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target, mode]) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"${mode ? ` TargetMode="${mode}"` : ''}/>`).join('')}</Relationships>`;

const mark = (tag: string, [col, row, dx = 0, dy = 0]: number[]) => `<xdr:${tag}><xdr:col>${col}</xdr:col><xdr:colOff>${px(dx)}</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>${px(dy)}</xdr:rowOff></xdr:${tag}>`;
export type Anchor = { one: number[]; size: [number, number] } | { two: [number[], number[]] } | { at: [number, number]; size: [number, number] };
const anchored = (a: Anchor, body: string) => ('one' in a ? `<xdr:oneCellAnchor>${mark('from', a.one)}<xdr:ext cx="${px(a.size[0])}" cy="${px(a.size[1])}"/>${body}<xdr:clientData/></xdr:oneCellAnchor>`
  : 'two' in a ? `<xdr:twoCellAnchor editAs="oneCell">${mark('from', a.two[0])}${mark('to', a.two[1])}${body}<xdr:clientData/></xdr:twoCellAnchor>`
    : `<xdr:absoluteAnchor><xdr:pos x="${px(a.at[0])}" y="${px(a.at[1])}"/><xdr:ext cx="${px(a.size[0])}" cy="${px(a.size[1])}"/>${body}<xdr:clientData/></xdr:absoluteAnchor>`);
let ids = 1;
const pic = (rel: string, alt: string, { crop = '', rot = 0, link = false, size = [120, 80] } = {}) => `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${ids += 1}" name="Picture ${ids}" descr="${alt}"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:${link ? 'link' : 'embed'}="${rel}"/>${crop ? `<a:srcRect ${crop}/>` : ''}<a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm${rot ? ` rot="${rot * 60000}"` : ''}><a:off x="0" y="0"/><a:ext cx="${px(size[0])}" cy="${px(size[1])}"/></a:xfrm><a:prstGeom prst="rect"/></xdr:spPr></xdr:pic>`;
const chartFrame = (rel: string, alt: string) => `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${ids += 1}" name="Chart ${ids}" descr="${alt}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${rel}"/></a:graphicData></a:graphic></xdr:graphicFrame>`;
const box = (words: string, fill: string) => `<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="${ids += 1}" name="Box ${ids}"/><xdr:cNvSpPr txBox="1"/></xdr:nvSpPr><xdr:spPr><a:prstGeom prst="rect"/><a:solidFill><a:srgbClr val="${fill}"/></a:solidFill></xdr:spPr><xdr:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="1100" b="1"/><a:t>${words}</a:t></a:r></a:p></xdr:txBody></xdr:sp>`;
const drawing = (...anchors: string[]) => `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${R}">${anchors.join('')}</xdr:wsDr>`;

type Ser = { name: string; cats: string; vals: string; /** Without these the chart only says where its numbers are. */ cache?: { name: string; cats: string[]; vals: number[] }; fill?: string };
const ser = (s: Ser, i: number) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>${s.name}</c:f>${s.cache ? `<c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${s.cache.name}</c:v></c:pt></c:strCache>` : ''}</c:strRef></c:tx>${s.fill ? `<c:spPr><a:solidFill><a:srgbClr val="${s.fill}"/></a:solidFill></c:spPr>` : ''}<c:cat><c:strRef><c:f>${s.cats}</c:f>${s.cache ? `<c:strCache>${s.cache.cats.map((v, n) => `<c:pt idx="${n}"><c:v>${v}</c:v></c:pt>`).join('')}</c:strCache>` : ''}</c:strRef></c:cat><c:val><c:numRef><c:f>${s.vals}</c:f>${s.cache ? `<c:numCache><c:formatCode>General</c:formatCode>${s.cache.vals.map((v, n) => `<c:pt idx="${n}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache>` : ''}</c:numRef></c:val></c:ser>`;
const chart = (kind: string, title: string, list: Ser[]) => {
  const round = kind === 'pieChart'; const inner = `${kind === 'barChart' ? '<c:barDir val="col"/><c:grouping val="clustered"/>' : ''}${kind === 'radarChart' ? '<c:radarStyle val="marker"/>' : ''}<c:varyColors val="${round ? 1 : 0}"/>${list.map(ser).join('')}${round ? '' : '<c:axId val="11"/><c:axId val="22"/>'}`;
  const axes = round ? '' : '<c:catAx><c:axId val="11"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="22"/></c:catAx><c:valAx><c:axId val="22"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/><c:crossAx val="11"/></c:valAx>';
  return `${HEAD}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${R}"><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>${title}</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:layout/><c:${kind}>${inner}</c:${kind}>${axes}</c:plotArea><c:legend><c:legendPos val="b"/></c:legend><c:plotVisOnly val="1"/></c:chart></c:chartSpace>`;
};

type V = string | number | null | { v?: string | number; s?: number; raw?: string };
const A = (c: number): string => (c < 26 ? '' : A(Math.floor(c / 26) - 1)) + String.fromCharCode(65 + (c % 26));
const cellXml = (v: V, r: number, c: number) => { if (v === null) return ''; const { v: value, s = 0, raw } = typeof v === 'object' ? v : { v }; const at = `r="${A(c)}${r + 1}"${s ? ` s="${s}"` : ''}`; return raw ? `<c ${at} ${raw}</c>` : value === undefined ? `<c ${at}/>` : typeof value === 'number' ? `<c ${at}><v>${value}</v></c>` : `<c ${at} t="inlineStr"><is><t>${value}</t></is></c>`; };
export type SheetSpec = { name: string; rows: V[][]; widths?: number[]; heights?: Record<number, number>; merges?: string[]; hidden?: boolean; before?: string; after?: string; links?: Link[]; drawing?: string; drawingLinks?: Link[]; area?: string; titles?: string };

export async function workbook(name: string, sheets: SheetSpec[], parts: Record<string, string | Buffer> = {}): Promise<Input> {
  const zip = new JSZip(); const types: string[] = [];
  const put = (p: string, body: string | Buffer, type?: string) => { zip.file(p, body); if (type) types.push(`<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`); };
  sheets.forEach((s, i) => {
    const n = i + 1; const links = [...(s.links ?? []), ...(s.drawing ? [['rDraw', 'drawing', `../drawings/drawing${n}.xml`] as Link] : [])];
    put(`xl/worksheets/sheet${n}.xml`, `${HEAD}<worksheet ${NS} xmlns:r="${R}">${s.before ?? ''}<sheetFormatPr defaultRowHeight="15"/>${s.widths ? `<cols>${s.widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : ''}<sheetData>${s.rows.map((row, r) => (row.length ? `<row r="${r + 1}"${s.heights?.[r] ? ` ht="${s.heights[r]}" customHeight="1"` : ''}>${row.map((v, c) => cellXml(v, r, c)).join('')}</row>` : '')).join('')}</sheetData>${s.merges ? `<mergeCells>${s.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}${s.after ?? ''}${s.drawing ? '<drawing r:id="rDraw"/>' : ''}${links.some((l) => l[1] === 'table') ? `<tableParts>${links.filter((l) => l[1] === 'table').map((l) => `<tablePart r:id="${l[0]}"/>`).join('')}</tableParts>` : ''}</worksheet>`, 'spreadsheetml.worksheet');
    if (links.length) zip.file(`xl/worksheets/_rels/sheet${n}.xml.rels`, rels(links));
    if (s.drawing) { put(`xl/drawings/drawing${n}.xml`, s.drawing, 'drawing'); zip.file(`xl/drawings/_rels/drawing${n}.xml.rels`, rels(s.drawingLinks ?? [])); }
  });
  put('xl/workbook.xml', `${HEAD}<workbook ${NS} xmlns:r="${R}"><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="s${i + 1}"/>`).join('')}</sheets><definedNames>${sheets.map((s, i) => `${s.area ? `<definedName name="_xlnm.Print_Area" localSheetId="${i}">${s.area}</definedName>` : ''}${s.titles ? `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${s.titles}</definedName>` : ''}`).join('')}</definedNames></workbook>`, 'spreadsheetml.sheet.main');
  zip.file('xl/_rels/workbook.xml.rels', rels([...sheets.map((_, i): Link => [`s${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`]), ['st', 'styles', 'styles.xml'], ['th', 'theme', 'theme/theme1.xml']]));
  zip.file('_rels/.rels', rels([['r1', 'officeDocument', 'xl/workbook.xml']]));
  const c = (n: string, v: string) => `<a:${n}><a:srgbClr val="${v}"/></a:${n}>`;
  put('xl/theme/theme1.xml', `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="x">${c('dk1', '000000')}${c('lt1', 'FFFFFF')}${c('dk2', '44546A')}${c('lt2', 'E7E6E6')}${c('accent1', '1657A2')}${c('accent2', 'ED7D31')}${c('accent3', '70AD47')}${c('accent4', 'FFC000')}${c('accent5', '5B9BD5')}${c('accent6', 'A5A5A5')}</a:clrScheme></a:themeElements></a:theme>`, 'theme');
  // 1 title · 2 head · 3 green · 4 cream · 5 money · 6 percent · 7 date · 8 code · 9 framed · 10 wrapped, in the middle
  put('xl/styles.xml', `${HEAD}<styleSheet ${NS}><numFmts count="1"><numFmt numFmtId="165" formatCode="&quot;$&quot;#,##0.00;[Red]\\-&quot;$&quot;#,##0.00"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="18"/><color rgb="FF1657A2"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><sz val="11"/><color theme="1"/><name val="Calibri"/></font></fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF093C4E"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD0F4DF"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF2DE"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"><color rgb="FF000000"/></left><right style="thin"><color rgb="FF000000"/></right><top style="thin"><color rgb="FF000000"/></top><bottom style="thin"><color rgb="FF000000"/></bottom></border></borders><cellXfs count="11"><xf fontId="0"/><xf fontId="1"/><xf fontId="2" fillId="2"/><xf fontId="3" fillId="3"/><xf fontId="3" fillId="4"/><xf fontId="0" numFmtId="165"/><xf fontId="0" numFmtId="10"/><xf fontId="0" numFmtId="14"/><xf fontId="0" numFmtId="49"/><xf fontId="0" borderId="1"/><xf fontId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf></cellXfs><dxfs count="2"><dxf><font><b/><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf><dxf><fill><patternFill><bgColor rgb="FFC6EFCE"/></patternFill></fill></dxf></dxfs></styleSheet>`, 'spreadsheetml.styles');
  for (const [p, body] of Object.entries(parts)) put(p, body, /charts\/chart/.test(p) ? 'drawingml.chart' : /tables\//.test(p) ? 'spreadsheetml.table' : undefined);
  zip.file('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="emf" ContentType="image/x-emf"/>${types.join('')}</Types>`);
  return { name, mimeType: XLSX, buffer: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }) };
}

const LOGO: Link = ['logo', 'image', '../media/logo.png']; const MEDIA = { 'xl/media/logo.png': file('mark.png'), 'xl/media/photo.jpg': file('photo.jpg'), 'xl/media/seal.png': file('seal.png') };

/** Four sheets that can be seen and one that can't, with eight pictures, two charts and a text box. Nothing in it has to be lost. */
export const busy = (name = 'busy.xlsx') => workbook(name, [
  {
    name: 'Invoice', widths: [18, 18, 18], heights: { 0: 30 }, merges: ['A1:C1'],
    rows: [[{ v: 'Invoice 2041', s: 1 }], [], [], [], [], [], [], [], ['Item', 'Quantity', 'Total'].map((v) => ({ v, s: 2 })), [{ v: 'Notebook', s: 3 }, { v: 2, s: 3 }, { v: '$12.00', s: 3 }], [{ v: 'Folder', s: 4 }, { v: 1, s: 4 }, { v: '$3.00', s: 4 }]],
    drawing: drawing(anchored({ two: [[3, 0], [5, 5, 52, 10]] }, pic('logo', 'Company logo', { size: [180, 120] })), anchored({ at: [10, 290], size: [90, 90] }, pic('seal', 'Paid seal'))), drawingLinks: [LOGO, ['seal', 'image', '../media/seal.png']],
  },
  {
    name: 'Catalogue', widths: [16, 24, 14], heights: { 1: 62, 2: 62, 3: 62 },
    rows: [['Picture', 'Name', 'Price'].map((v) => ({ v, s: 2 })), [null, { v: 'Desk lamp', s: 9 }, { v: 1234.5, s: 5 }], [null, { v: 'Desk lamp, blue', s: 9 }, { v: -20, s: 5 }], [null, { v: 'Chair', s: 9 }, { v: 99.5, s: 5 }]],
    drawing: drawing(...[1, 2, 3].map((r) => anchored({ two: [[0, r, 6, 4], [0, r, 108, 72]] }, pic(r === 2 ? 'logo' : 'photo', `Product ${r}`, { size: [102, 68], crop: r === 3 ? 'l="25000" r="25000"' : '' }))), anchored({ one: [4, 0], size: [60, 40] }, pic('logo', 'Company logo again'))),
    drawingLinks: [LOGO, ['photo', 'image', '../media/photo.jpg']],
  },
  {
    name: 'Sales', widths: [14, 12, 12],
    rows: [['Month', 'North', 'South'].map((v) => ({ v, s: 2 })), ['January', 120, 80], ['February', 150, 95], ['March', 90, 130], ['April', 170, 110]],
    drawing: drawing(anchored({ two: [[4, 0], [11, 14]] }, chartFrame('c1', 'Sales by month')), anchored({ two: [[4, 16], [9, 30]] }, chartFrame('c2', '')), anchored({ one: [0, 8], size: [200, 60] }, box('Checked by the office', 'FFF2DE'))),
    drawingLinks: [['c1', 'chart', '../charts/chart1.xml'], ['c2', 'chart', '../charts/chart2.xml']],
  },
  {
    name: 'Rules', widths: [16, 14, 14, 16], before: '<sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews>',
    rows: [['Code', 'Share', 'Score', 'Due'], [{ v: '00417', s: 8 }, { v: 0.125, s: 6 }, 35, { v: 46023, s: 7 }], [{ v: '00052', s: 8 }, { v: 0.5, s: 6 }, 88, { v: 46100, s: 7 }], [{ raw: 't="inlineStr"><is><r><t>Half </t></r><r><rPr><b/><color rgb="FFBD253D"/></rPr><t>red</t></r></is>' }, { v: 1, s: 6 }, 61, { v: 46200, s: 7 }]],
    after: '<conditionalFormatting sqref="C2:C4"><cfRule type="cellIs" dxfId="0" priority="1" operator="lessThan"><formula>50</formula></cfRule><cfRule type="cellIs" dxfId="1" priority="2" operator="greaterThan"><formula>80</formula></cfRule></conditionalFormatting>', links: [['t1', 'table', '../tables/table1.xml']],
  },
  { name: 'Secret', hidden: true, rows: [['Do not show']], drawing: drawing(anchored({ one: [1, 1], size: [50, 50] }, pic('logo', 'Hidden logo'))), drawingLinks: [LOGO] },
], {
  ...MEDIA,
  'xl/charts/chart1.xml': chart('barChart', 'Sales by month', [{ name: 'Sales!$B$1', cats: 'Sales!$A$2:$A$5', vals: 'Sales!$B$2:$B$5', fill: '1657A2', cache: { name: 'North', cats: ['January', 'February', 'March', 'April'], vals: [120, 150, 90, 170] } }, { name: 'Sales!$C$1', cats: 'Sales!$A$2:$A$5', vals: 'Sales!$C$2:$C$5', fill: 'FFB51B', cache: { name: 'South', cats: ['January', 'February', 'March', 'April'], vals: [80, 95, 130, 110] } }]),
  'xl/charts/chart2.xml': chart('pieChart', 'North', [{ name: 'Sales!$B$1', cats: 'Sales!$A$2:$A$5', vals: 'Sales!$B$2:$B$5' }]),
  'xl/tables/table1.xml': `${HEAD}<table ${NS} id="1" name="T1" displayName="T1" ref="A1:D4"><autoFilter ref="A1:D4"/><tableColumns count="4"><tableColumn id="1" name="Code"/><tableColumn id="2" name="Share"/><tableColumn id="3" name="Score"/><tableColumn id="4" name="Due"/></tableColumns><tableStyleInfo name="TableStyleMedium2" showRowStripes="1"/></table>`,
});

/** Things no converter can bring along, each of which has to be told: a linked picture, an old Windows drawing, a broken picture, a radar chart and an arrow. */
export const broken = (name = 'broken.xlsx') => workbook(name, [{
  name: 'Parts', widths: [14, 14, 14], rows: [['One', 'Two', 'Three'], [1, 2, 3], [4, 5, 6]],
  drawing: drawing(
    anchored({ one: [4, 0], size: [90, 60] }, pic('logo', 'The one that works')), anchored({ one: [4, 5], size: [90, 60] }, pic('far', 'On another computer', { link: true })), anchored({ one: [4, 10], size: [90, 60] }, pic('emf', 'Old drawing')),
    anchored({ one: [4, 15], size: [90, 60] }, pic('gone', 'Broken')), anchored({ one: [4, 20], size: [300, 200] }, chartFrame('radar', 'Radar')), anchored({ two: [[0, 5], [2, 6]] }, '<xdr:cxnSp macro=""><xdr:nvCxnSpPr><xdr:cNvPr id="99" name="Arrow"/><xdr:cNvCxnSpPr/></xdr:nvCxnSpPr><xdr:spPr/></xdr:cxnSp>'),
  ),
  drawingLinks: [LOGO, ['far', 'image', 'https://tracker.example/logo.png', 'External'], ['emf', 'image', '../media/old.emf'], ['gone', 'image', '../media/gone.png'], ['radar', 'chart', '../charts/chart1.xml']],
}], { ...MEDIA, 'xl/media/old.emf': Buffer.concat([Buffer.from([1, 0, 0, 0]), Buffer.alloc(36), Buffer.from(' EMF'), Buffer.alloc(60)]), 'xl/media/gone.png': Buffer.from('this is not a picture at all'), 'xl/charts/chart1.xml': chart('radarChart', 'Radar', [{ name: 'Parts!$A$1', cats: 'Parts!$A$2:$A$3', vals: 'Parts!$B$2:$B$3' }]) });

/** A wide, sideways sheet with its own print settings, whose logo lies over filled cells. */
export const printed = (name = 'printed.xlsx') => workbook(name, [{
  name: 'Plan', widths: Array.from({ length: 12 }, () => 12), heights: { 0: 24 }, titles: 'Plan!$1:$1', area: 'Plan!$A$1:$L$60',
  rows: [Array.from({ length: 12 }, (_, c) => ({ v: `Col ${c + 1}`, s: 2 })), ...Array.from({ length: 62 }, (_, r) => Array.from({ length: 12 }, (_u, c) => (r + 1) * (c + 1)))],
  after: '<pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="1" orientation="landscape"/><headerFooter><oddFooter>&amp;LPlan&amp;RPage &amp;P of &amp;N</oddFooter></headerFooter><rowBreaks count="1" manualBreakCount="1"><brk id="20" max="16383" man="1"/></rowBreaks>',
  drawing: drawing(anchored({ one: [2, 3], size: [120, 80] }, pic('logo', 'Over the numbers'))), drawingLinks: [LOGO],
}], MEDIA);
