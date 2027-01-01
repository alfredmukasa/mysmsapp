/** What Convert takes and makes, for the part under the box. A test checks every line of it against what the site really does. */
import { FileText, Image, Mail, PenTool, Presentation, Sheet, type LucideIcon } from 'lucide-react';

type Way = { label: string; /** A file ending, for its icon. */ from: string; to: string; does: string };
export type Family = { id: string; label: string; Icon: LucideIcon; formats: string[]; ways: Way[] };

export const FAMILIES: Family[] = [
  {
    id: 'documents', label: 'Documents', Icon: FileText,
    formats: ['PDF', 'DOCX', 'DOC', 'DOCM', 'DOTX', 'ODT', 'RTF', 'TXT', 'MD', 'PUB', 'WPD'],
    ways: [
      { label: 'PDF to Word', from: 'pdf', to: 'word', does: 'Text you can edit' },
      { label: 'Word to PDF', from: 'docx', to: 'pdf', does: 'Ready to print or send' },
      { label: 'PDF to Excel', from: 'pdf', to: 'excel', does: 'Tables as real cells' },
      { label: 'PDF to text', from: 'pdf', to: 'txt', does: 'Also from scans' },
      { label: 'Compress a PDF', from: 'pdf', to: 'compress', does: 'A smaller file' },
      { label: 'Split a PDF', from: 'pdf', to: 'split', does: 'Only the pages you need' },
    ],
  },
  {
    id: 'pictures', label: 'Pictures', Icon: Image,
    formats: ['JPG', 'PNG', 'WEBP', 'HEIC', 'HEIF', 'AVIF', 'GIF', 'BMP', 'TIFF', 'SVG', 'ICO', 'JFIF', 'RAW', 'CR2', 'CR3', 'NEF', 'ARW', 'DNG', 'ORF', 'RW2', 'RAF'],
    ways: [
      { label: 'HEIC to JPG', from: 'heic', to: 'jpg', does: 'iPhone photos that open anywhere' },
      { label: 'PNG to JPG', from: 'png', to: 'jpg', does: 'For sending and uploading' },
      { label: 'JPG to PDF', from: 'jpg', to: 'pdf', does: 'One picture or many' },
      { label: 'RAW to JPG', from: 'cr2', to: 'jpg', does: 'Canon, Nikon, Sony and more' },
      { label: 'Image to text', from: 'png', to: 'txt', does: 'Reads the words in it' },
      { label: 'Resize a picture', from: 'jpg', to: 'resize', does: 'Any size you type' },
    ],
  },
  {
    id: 'spreadsheets', label: 'Spreadsheets', Icon: Sheet,
    formats: ['XLSX', 'XLSM', 'XLTX', 'XLS', 'CSV', 'TSV', 'ODS'],
    ways: [
      { label: 'Excel to PDF', from: 'xlsx', to: 'pdf', does: 'Pages that print well' },
      { label: 'Excel to Word', from: 'xlsx', to: 'word', does: 'Tables, pictures and charts' },
      { label: 'Excel to CSV', from: 'xlsx', to: 'csv', does: 'Plain data for other apps' },
      { label: 'CSV to Excel', from: 'csv', to: 'excel', does: 'A real workbook' },
    ],
  },
  {
    id: 'slides', label: 'Slides', Icon: Presentation,
    formats: ['PPTX', 'PPT', 'PPTM', 'PPSX', 'PPS', 'ODP'],
    ways: [
      { label: 'PowerPoint to PDF', from: 'pptx', to: 'pdf', does: 'One slide on each page' },
      { label: 'OpenDocument to PDF', from: 'odp', to: 'pdf', does: 'From LibreOffice and others' },
    ],
  },
  {
    id: 'email', label: 'Email', Icon: Mail,
    formats: ['EML', 'MSG'],
    ways: [
      { label: 'Email to PDF', from: 'eml', to: 'pdf', does: 'A copy to keep or print' },
      { label: 'Email to Word', from: 'msg', to: 'word', does: 'Text you can edit' },
      { label: 'Email to text', from: 'eml', to: 'txt', does: 'Only the words' },
    ],
  },
  {
    id: 'design', label: 'Design', Icon: PenTool,
    formats: ['PSD', 'PSB', 'AI', 'EPS', 'XCF'],
    ways: [
      { label: 'Photoshop to PNG', from: 'psd', to: 'png', does: 'Opens without Photoshop' },
      { label: 'Illustrator to PNG', from: 'ai', to: 'png', does: 'A picture of your drawing' },
      { label: 'EPS to JPG', from: 'eps', to: 'jpg', does: 'For screens and documents' },
      { label: 'GIMP to JPG', from: 'xcf', to: 'jpg', does: 'Easy to send' },
    ],
  },
];
