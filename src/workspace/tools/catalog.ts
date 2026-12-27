/** Every tool, in the order it is shown. The menu, the tools page and each tool's own page all read this list. */
import {
  ArrowDownUp, Combine, Crop, Droplets, FileOutput, FileText, FileType, FileUp, Gauge, Globe, Hash, Image, Images, Link as LinkIcon, type LucideIcon, Minimize2, QrCode, Replace, RotateCw, Scaling, ScanText, Scissors, Stamp,
} from 'lucide-react';

export type GroupId = 'pdf' | 'word' | 'pictures' | 'web';
export type Group = { id: GroupId; label: string; title: string; line: string; Icon: LucideIcon };
export const groups: Group[] = [
  { id: 'pdf', label: 'PDF', title: 'PDF tools', line: 'Join, split, shrink, number and mark your PDFs.', Icon: FileText },
  { id: 'word', label: 'Word', title: 'Word tools', line: 'Go between Word and PDF, with tables and pictures kept.', Icon: FileType },
  { id: 'pictures', label: 'Pictures', title: 'Picture tools', line: 'Resize, crop, shrink and convert your photos.', Icon: Images },
  { id: 'web', label: 'Web', title: 'Web tools', line: 'Small helpers for links and sharing.', Icon: Globe },
];

/** What a file is, as far as the tools care. */
export type Kind = 'pdf' | 'word' | 'picture';
const PICTURE = /\.(png|jpe?g|jfif|webp|gif|bmp|avif|heic|heif|svg|ico|tiff?)$/i;
export const kindOf = (f: File): Kind | null => {
  if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) return 'pdf';
  if (/\.docx$/i.test(f.name)) return 'word';
  return PICTURE.test(f.name) || (f.type.startsWith('image/') && !/\.\w+$/.test(f.name)) ? 'picture' : null;
};

/** One of the two cards at the top of a tool: what goes in, and what comes out. */
export type Face = { icon: 'pdf' | 'word' | 'img' | 'txt' | 'qr' | LucideIcon; label: string; /** Several files, a smaller one, or one lying on its side. */ look?: 'stack' | 'small' | 'turned' };
type Work = { /** The kind of file it takes. */ takes?: Kind; /** It can work on several files together. */ many?: boolean; /** What the box for files asks for. */ ask: string; from: Face; to: Face };
export type Tool = { id: string; group: GroupId; title: string; line: string; Icon: LucideIcon; /** Other words people search for. */ words: string } & Work;

const [pdf, word, img] = (['pdf', 'word', 'img'] as const).map((icon) => (label: string, look?: Face['look']): Face => ({ icon, label, look }));
export const tools: Tool[] = [
  { id: 'merge-pdf', group: 'pdf', title: 'Merge PDF', line: 'Join several PDFs into one, in the order you choose.', Icon: Combine, words: 'combine join put together', takes: 'pdf', many: true, ask: 'Select the PDFs to join', from: pdf('PDFs', 'stack'), to: pdf('ONE PDF') },
  { id: 'split-pdf', group: 'pdf', title: 'Split PDF', line: 'Cut one PDF into several, by page or by range.', Icon: Scissors, words: 'separate cut extract divide', takes: 'pdf', ask: 'Select the PDF to split', from: pdf('PDF'), to: pdf('PDFs', 'stack') },
  { id: 'arrange-pdf', group: 'pdf', title: 'Arrange pages', line: 'Move, turn or remove pages by looking at them.', Icon: ArrowDownUp, words: 'organise organize reorder delete remove extract pages sort', takes: 'pdf', ask: 'Select the PDF to arrange', from: pdf('PDF'), to: pdf('IN ORDER') },
  { id: 'compress-pdf', group: 'pdf', title: 'Compress PDF', line: 'Make a PDF smaller, or fit it under a size limit.', Icon: Minimize2, words: 'shrink reduce size email limit mb court upload', takes: 'pdf', many: true, ask: 'Select the PDFs to make smaller', from: pdf('PDF'), to: pdf('SMALLER', 'small') },
  { id: 'rotate-pdf', group: 'pdf', title: 'Rotate PDF', line: 'Turn every page, or only the ones that are sideways.', Icon: RotateCw, words: 'turn sideways upside down', takes: 'pdf', ask: 'Select the PDF to rotate', from: pdf('PDF', 'turned'), to: pdf('UPRIGHT') },
  { id: 'number-pdf', group: 'pdf', title: 'Page numbers', line: 'Add page numbers where you want them.', Icon: Hash, words: 'numbering pagination footer', takes: 'pdf', many: true, ask: 'Select the PDFs to number', from: pdf('PDF'), to: pdf('1, 2, 3') },
  { id: 'bates-numbers', group: 'pdf', title: 'Bates numbers', line: 'Number every page across a whole set of files, for court and records.', Icon: Stamp, words: 'legal law court evidence discovery exhibit record government foi', takes: 'pdf', many: true, ask: 'Select the PDFs to number', from: pdf('PDFs', 'stack'), to: pdf('000001', 'stack') },
  { id: 'watermark-pdf', group: 'pdf', title: 'Watermark PDF', line: 'Write Draft, Confidential or your own words across each page.', Icon: Droplets, words: 'stamp draft confidential copy mark', takes: 'pdf', many: true, ask: 'Select the PDFs to mark', from: pdf('PDF'), to: pdf('MARKED') },
  { id: 'pdf-to-text', group: 'pdf', title: 'PDF to text', line: 'Take the words out of a PDF, even from scanned pages.', Icon: FileOutput, words: 'extract copy ocr scan txt read', takes: 'pdf', many: true, ask: 'Select the PDFs to read', from: pdf('PDF'), to: { icon: 'txt', label: 'TEXT' } },
  { id: 'word-to-pdf', group: 'word', title: 'Word to PDF', line: 'Turn a Word document into a PDF that looks the same.', Icon: FileUp, words: 'docx doc convert save as', takes: 'word', many: true, ask: 'Select the Word files to convert', from: word('WORD'), to: pdf('PDF') },
  { id: 'pdf-to-word', group: 'word', title: 'PDF to Word', line: 'Turn a PDF into a Word document you can edit.', Icon: FileType, words: 'docx doc convert edit editable', takes: 'pdf', many: true, ask: 'Select the PDFs to convert', from: pdf('PDF'), to: word('WORD') },
  { id: 'resize-picture', group: 'pictures', title: 'Resize picture', line: 'Set the size in pixels, percent, or for print.', Icon: Scaling, words: 'image photo scale dimensions width height 4x6 a4 instagram', takes: 'picture', many: true, ask: 'Select the pictures to resize', from: img('PHOTO'), to: img('ANY SIZE', 'small') },
  { id: 'crop-picture', group: 'pictures', title: 'Crop picture', line: 'Cut away the edges and keep the part you want.', Icon: Crop, words: 'image photo trim cut square', takes: 'picture', ask: 'Select the picture to crop', from: img('PHOTO'), to: img('CROPPED') },
  { id: 'compress-picture', group: 'pictures', title: 'Compress picture', line: 'Make photos smaller, or fit them under a size limit.', Icon: Gauge, words: 'image photo shrink reduce size kb mb limit upload form', takes: 'picture', many: true, ask: 'Select the pictures to make smaller', from: img('PHOTO'), to: img('SMALLER', 'small') },
  { id: 'convert-picture', group: 'pictures', title: 'Convert picture', line: 'Go between JPG, PNG and WebP, and open iPhone photos.', Icon: Replace, words: 'image photo heic heif tiff svg jpg jpeg png webp iphone', takes: 'picture', many: true, ask: 'Select the pictures to convert', from: img('HEIC'), to: img('JPG') },
  { id: 'rotate-picture', group: 'pictures', title: 'Rotate picture', line: 'Turn photos the right way up.', Icon: RotateCw, words: 'image photo turn sideways', takes: 'picture', many: true, ask: 'Select the pictures to rotate', from: img('PHOTO', 'turned'), to: img('UPRIGHT') },
  { id: 'picture-to-pdf', group: 'pictures', title: 'Picture to PDF', line: 'Put photos or scans in one PDF, ready to send.', Icon: Image, words: 'image photo jpg to pdf scan receipt combine', takes: 'picture', many: true, ask: 'Select the pictures for your PDF', from: img('PHOTOS', 'stack'), to: pdf('PDF') },
  { id: 'picture-to-text', group: 'pictures', title: 'Picture to text', line: 'Read the words in a photo or screenshot.', Icon: ScanText, words: 'image photo ocr extract copy scan', takes: 'picture', many: true, ask: 'Select the pictures to read', from: img('PHOTO'), to: { icon: 'txt', label: 'TEXT' } },
  { id: 'qr-code', group: 'web', title: 'QR code', line: 'Make a code for a link, Wi-Fi, a contact card and more.', Icon: QrCode, words: 'qr generator barcode wifi vcard scan link', ask: '', from: { icon: LinkIcon, label: 'LINK' }, to: { icon: 'qr', label: 'QR CODE' } },
];

export const toolById = (id = '') => tools.find((t) => t.id === id);
export const groupById = (id = '') => groups.find((g) => g.id === id);
/** The tools that can work on this kind of file, whichever group they are in. */
export const toolsFor = (kind: Kind) => tools.filter((t) => t.takes === kind);
export const inGroup = (id: GroupId) => tools.filter((t) => t.group === id);

/** Every word typed must appear somewhere in the tool's name or description. */
export const searchTools = (query: string, from: Tool[] = tools) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return from.filter((t) => { const all = `${t.title} ${t.line} ${t.words} ${groupById(t.group)!.title}`.toLowerCase(); return words.every((w) => all.includes(w)); });
};
