/** Makes Office files and emails to try the converters with, the way Excel, Word and Outlook write them. */
import JSZip from 'jszip';
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from 'docx';
import { burn, type Entry } from '@kenjiuno/msgreader/lib/Burner.js';
import type { Input } from './made';

export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const rels = (list: Array<[string, string, string?]>) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([type, target, mode], i) => `<Relationship Id="rId${i + 1}" Type="${R}/${type}" Target="${target}"${mode ? ` TargetMode="${mode}"` : ''}/>`).join('')}</Relationships>`;

/** A sales report: a joined title, colours from the theme, money, dates, codes, a formula, a hidden sheet and a chart. */
export async function excel(name = 'sales.xlsx', { rows = 3 } = {}): Promise<Input> {
  const zip = new JSZip();
  const words = ['Sales report 2026', 'Code', 'Customer', 'Paid on', 'Amount', 'Share', '00417', 'Zoë &amp; Sons', 'Müller GmbH', 'Site', 'Second sheet', 'SECRET', '&lt;b&gt;x&lt;/b&gt;', '=1+1'];
  const line = (r: number) => `<row r="${r}"><c r="A${r}" t="s" s="4"><v>6</v></c><c r="B${r}" t="s"><v>${r % 2 ? 7 : 8}</v></c><c r="C${r}" s="2"><v>${46023 + r}</v></c><c r="D${r}" s="3"><v>${r % 2 ? -1234.5 : 98765.432}</v></c><c r="E${r}" s="5"><v>0.125</v></c></row>`;
  zip.file('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${XLSX}.main+xml"/></Types>`);
  zip.file('_rels/.rels', rels([['officeDocument', 'xl/workbook.xml']]));
  zip.file('xl/workbook.xml', `${HEAD}<workbook ${S} xmlns:r="${R}"><sheets><sheet name="Sales" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" r:id="rId2"/><sheet name="Private" sheetId="3" state="hidden" r:id="rId3"/></sheets><definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">Sales!$1:$2</definedName></definedNames></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', rels([['worksheet', 'worksheets/sheet1.xml'], ['worksheet', 'worksheets/sheet2.xml'], ['worksheet', 'worksheets/sheet3.xml'], ['styles', 'styles.xml'], ['sharedStrings', 'sharedStrings.xml'], ['theme', 'theme/theme1.xml']]));
  zip.file('xl/sharedStrings.xml', `${HEAD}<sst ${S}>${words.map((w, i) => (i === 2 ? '<si><r><t>Cust</t></r><r><rPr><b/></rPr><t>omer</t></r></si>' : `<si><t>${w}</t></si>`)).join('')}</sst>`);
  zip.file('xl/theme/theme1.xml', `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="1F6FEB"/></a:accent1></a:clrScheme></a:themeElements></a:theme>`);
  zip.file('xl/styles.xml', `${HEAD}<styleSheet ${S}><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="&quot;$&quot;#,##0.00;[Red]\\-&quot;$&quot;#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><color theme="0"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor theme="4"/></patternFill></fill></fills><borders count="1"><border/></borders><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0"><alignment horizontal="center"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="0"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0"/></cellXfs></styleSheet>`);
  zip.file('xl/worksheets/sheet1.xml', `${HEAD}<worksheet ${S} xmlns:r="${R}"><cols><col min="1" max="1" width="9" customWidth="1"/><col min="2" max="2" width="22" customWidth="1"/><col min="3" max="3" width="4" customWidth="1"/></cols><sheetData><row r="1"><c r="A1" t="s" s="1"><v>0</v></c></row><row r="2">${['A', 'B', 'C', 'D', 'E'].map((c, i) => `<c r="${c}2" t="s"><v>${i + 1}</v></c>`).join('')}</row>${Array.from({ length: rows }, (_, i) => line(i + 3)).join('')}<row r="${rows + 3}"><c r="A${rows + 3}" t="s"><v>9</v></c><c r="D${rows + 3}" s="3"><f>SUM(D3:D${rows + 2})</f><v>96296.43</v></c><c r="E${rows + 3}"><f>NOW()</f></c></row></sheetData><mergeCells count="1"><mergeCell ref="A1:E1"/></mergeCells><hyperlinks><hyperlink ref="A${rows + 3}" r:id="rId1"/></hyperlinks><drawing r:id="rId2"/></worksheet>`);
  zip.file('xl/worksheets/_rels/sheet1.xml.rels', rels([['hyperlink', 'https://example.com/site', 'External'], ['drawing', '../drawings/drawing1.xml']]));
  zip.file('xl/drawings/_rels/drawing1.xml.rels', rels([['chart', '../charts/chart1.xml']]));
  zip.file('xl/worksheets/sheet2.xml', `${HEAD}<worksheet ${S}><sheetData><row r="1"><c r="A1" t="s"><v>10</v></c></row><row r="3"><c r="B3" t="s"><v>12</v></c><c r="C3" t="b"><v>1</v></c><c r="D3" t="s"><v>13</v></c></row></sheetData></worksheet>`);
  zip.file('xl/worksheets/sheet3.xml', `${HEAD}<worksheet ${S}><sheetData><row r="1"><c r="A1" t="s"><v>11</v></c></row></sheetData></worksheet>`);
  return { name, mimeType: XLSX, buffer: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }) };
}

/** What is in an Excel file: each sheet's cells as text, or as a number. */
export async function openExcel(data: Buffer): Promise<{ names: string[]; cells: Array<Record<string, string | number | boolean>>; styles: string; sheets: string[] }> {
  const zip = await JSZip.loadAsync(data);
  const text = (f: string) => zip.file(f)!.async('string');
  const un = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const names = [...(await text('xl/workbook.xml')).matchAll(/<sheet name="([^"]*)"/g)].map((m) => un(m[1]));
  const sheets = await Promise.all(names.map((_, i) => text(`xl/worksheets/sheet${i + 1}.xml`)));
  const cells = sheets.map((xml) => Object.fromEntries([...xml.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)].filter((m) => m[3]).map((m) => {
    const t = /<t[^>]*>(.*?)<\/t>/s.exec(m[3]); const v = /<v>(.*?)<\/v>/.exec(m[3]);
    return [m[1], t ? un(t[1]) : /t="b"/.test(m[2]) ? v![1] === '1' : Number(v![1])];
  })));
  return { names, cells, styles: await text('xl/styles.xml'), sheets };
}

const cell = (text: string, more: object = {}, bold = false) => new TableCell({ ...more, width: { size: 2400, type: WidthType.DXA }, children: [new Paragraph({ children: [new TextRun({ text, bold })] })] });
/** A Word file with a heading, some text and a price table whose first cell is joined over two columns. */
export async function word(name = 'offer.docx', tables = true): Promise<Input> {
  const row = (...texts: string[]) => new TableRow({ children: texts.map((t) => cell(t)) });
  const doc = new Document({ sections: [{ children: [
    new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun('Offer')] }), new Paragraph('Thank you for asking.'),
    ...(tables ? [
      new Paragraph('Prices'),
      new Table({ rows: [new TableRow({ tableHeader: true, children: [cell('Item', { columnSpan: 2 }, true), cell('Price', {}, true), cell('Ordered', {}, true)] }), row('A-1', 'Desk', '$1,250.00', '31/01/2026'), row('A-2', 'Chair', '$99.50', '02/02/2026'), row('007', 'Lamp', '12%', '+1 416 555 0100')] }),
    ] : []),
    new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun('The end')] }),
  ] }] });
  return { name, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from(await Packer.toBuffer(doc)) };
}

export const PIXELS = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==';

type Part = { type: string; name?: string; id?: string; data: Buffer };
/** An email as mail programs save it. */
let letters = 0;
export function eml(name: string, { html, text = 'Plain words', parts = [], headers = {} }: { html?: string; text?: string; parts?: Part[]; headers?: Record<string, string> }): Input {
  const lines = { From: '=?UTF-8?B?Wm/DqyBCYWtlcg==?= <zoe@example.com>', To: 'Sam Lee <sam@example.org>, office@example.org', Cc: 'legal@example.org', Subject: 'Contract for =?UTF-8?Q?M=C3=BCller?=', Date: 'Tue, 03 Mar 2026 09:05:00 -0500', 'MIME-Version': '1.0', ...headers };
  const body = (type: string, words: string) => `Content-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(words).toString('base64').replace(/.{76}/g, '$&\r\n')}\r\n`;
  letters += 1; const [mix, alt] = [`mix${letters}`, `alt${letters}`]; // each email needs its own dividers
  const files = parts.map((p) => `--${mix}\r\nContent-Type: ${p.type}${p.name ? `; name="${p.name}"` : ''}\r\nContent-Transfer-Encoding: ${p.type === 'message/rfc822' ? '7bit' : 'base64'}\r\n${p.id ? `Content-ID: <${p.id}>\r\nContent-Disposition: inline${p.name ? `; filename="${p.name}"` : ''}` : `Content-Disposition: attachment${p.name ? `; filename="${p.name}"` : ''}`}\r\n\r\n${p.type === 'message/rfc822' ? p.data.toString() : p.data.toString('base64').replace(/.{76}/g, '$&\r\n')}\r\n`);
  const letter = `--${alt}\r\n${body('text/plain', text)}${html === undefined ? '' : `--${alt}\r\n${body('text/html', html)}`}--${alt}--\r\n`;
  return { name, mimeType: 'message/rfc822', buffer: Buffer.from(`${Object.entries(lines).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\nContent-Type: multipart/mixed; boundary="${mix}"\r\n\r\n--${mix}\r\nContent-Type: multipart/alternative; boundary="${alt}"\r\n\r\n${letter}${files.join('')}--${mix}--\r\n`) };
}

/** An Outlook message, with the web page wrapped in RTF as Outlook often does. */
export function msg(name: string, { rtf, body, files = [], inside }: { rtf?: string; body?: string; files?: Array<{ name: string; data: Buffer }>; /** An email attached to this one. */ inside?: { subject: string; body: string } }): Input {
  const entries: Entry[] = [{ name: 'Root Entry', type: 5, length: 0, children: [] }];
  const add = (to: number, e: Entry) => { entries.push(e); entries[to].children!.push(entries.length - 1); return entries.length - 1; };
  const doc = (to: number, label: string, data: Buffer) => add(to, { name: label, type: 2, length: data.length, binaryProvider: () => Uint8Array.from(data) }); // memory of its own, which the writer needs
  const say = (to: number, id: string, words: string) => doc(to, `__substg1.0_${id}001F`, Buffer.from(words, 'utf16le'));
  const props = (to: number, skip: number, list: Array<[number, number, bigint | number]> = []) => { const b = Buffer.alloc(skip + list.length * 16); list.forEach(([tag, , v], i) => { b.writeUInt32LE(tag, skip + i * 16); b.writeUInt32LE(6, skip + i * 16 + 4); b.writeBigUInt64LE(BigInt(v), skip + i * 16 + 8); }); return doc(to, '__properties_version1.0', b); };
  const time = (BigInt(Date.UTC(2026, 2, 3, 14, 5)) + 11644473600000n) * 10000n;
  props(0, 32, [[0x00390040, 0, time], [0x3fde0003, 0, 65001]]);
  say(0, '001A', 'IPM.Note'); say(0, '0037', 'Meeting in Kraków'); say(0, '0C1A', 'Zoë Baker'); say(0, '0C1F', 'zoe@example.com'); say(0, '5D01', 'zoe@example.com');
  if (body) say(0, '1000', body);
  if (rtf) { const raw = Buffer.from(rtf, 'latin1'); const top = Buffer.alloc(16); top.writeUInt32LE(raw.length + 12, 0); top.writeUInt32LE(raw.length, 4); top.write('MELA', 8, 'latin1'); doc(0, '__substg1.0_10090102', Buffer.concat([top, raw])); }
  [['Sam Lee', 'sam@example.org', 1], ['Legal', 'legal@example.org', 2]].forEach(([who, mail, type], i) => {
    const at = add(0, { name: `__recip_version1.0_#0000000${i}`, type: 1, length: 0, children: [] });
    props(at, 8, [[0x0c150003, 0, type as number]]); say(at, '3001', who as string); say(at, '3003', mail as string); say(at, '39FE', mail as string);
  });
  files.forEach((f, i) => {
    const at = add(0, { name: `__attach_version1.0_#0000000${i}`, type: 1, length: 0, children: [] });
    props(at, 8, [[0x37050003, 0, 1]]); doc(at, '__substg1.0_37010102', f.data); say(at, '3704', f.name); say(at, '3707', f.name);
  });
  if (inside) {
    const at = add(0, { name: `__attach_version1.0_#0000000${files.length}`, type: 1, length: 0, children: [] });
    props(at, 8, [[0x37050003, 0, 5]]); say(at, '3001', inside.subject);
    const deep = add(at, { name: '__substg1.0_3701000D', type: 1, length: 0, children: [] });
    props(deep, 24); say(deep, '001A', 'IPM.Note'); say(deep, '0037', inside.subject); say(deep, '1000', inside.body);
  }
  return { name, mimeType: 'application/vnd.ms-outlook', buffer: Buffer.from(burn(entries)) };
}
