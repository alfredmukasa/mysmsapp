import { actions, detectKind, defaultOptions, type FileKind, type ToolAction, type ToolOptions } from './toolActions';

export type Target = 'jpg' | 'png' | 'webp' | 'pdf' | 'txt' | 'word';
export const targets: { id: Target; label: string }[] = [
  { id: 'jpg', label: 'JPG' },
  { id: 'png', label: 'PNG' },
  { id: 'webp', label: 'WebP' },
  { id: 'pdf', label: 'PDF' },
  { id: 'word', label: 'Word' },
  { id: 'txt', label: 'Text' },
];

export type Service = { id: string; label: string; actionId: string; patch?: Partial<ToolOptions> };

const jpg = { format: 'image/jpeg' } as const;
const png = { format: 'image/png' } as const;
const webp = { format: 'image/webp' } as const;
const pdf = { format: 'application/pdf' } as const;

/* What each kind of file can become. Order = order shown. */
export const services: Record<FileKind, Service[]> = {
  image: [
    { id: 'jpg', label: 'JPG', actionId: 'convert', patch: jpg },
    { id: 'png', label: 'PNG', actionId: 'convert', patch: png },
    { id: 'webp', label: 'WebP', actionId: 'convert', patch: webp },
    { id: 'pdf', label: 'PDF', actionId: 'image-to-pdf' },
    { id: 'txt', label: 'Text (OCR)', actionId: 'ocr' },
    { id: 'compress', label: 'Compress', actionId: 'compress-image' },
    { id: 'resize', label: 'Resize', actionId: 'resize' },
    { id: 'rotate', label: 'Rotate', actionId: 'rotate' },
  ],
  // Documents never become images — only other document formats.
  pdf: [
    { id: 'word', label: 'Word', actionId: 'to-word' },
    { id: 'txt', label: 'Text', actionId: 'to-text' },
    { id: 'compress', label: 'Compress', actionId: 'compress' },
    { id: 'split', label: 'Split', actionId: 'split' },
  ],
  docx: [
    { id: 'pdf', label: 'PDF', actionId: 'word-to-pdf' },
  ],
  server: [
    { id: 'jpg', label: 'JPG', actionId: 'server-convert', patch: jpg },
    { id: 'png', label: 'PNG', actionId: 'server-convert', patch: png },
    { id: 'webp', label: 'WebP', actionId: 'server-convert', patch: webp },
    { id: 'pdf', label: 'PDF', actionId: 'server-convert', patch: pdf },
  ],
};

export const serviceFor = (kind: FileKind, id: string): Service =>
  services[kind].find((s) => s.id === id) ?? services[kind][0];

/* Best first choice for a file, given the chosen target.
   If the chosen target doesn't fit this file, fall back to its natural default. */
export const defaultService = (file: File, kind: FileKind, target: Target): Service => {
  const list = servicesForFile(file, kind);
  return list.find((s) => s.id === target) ?? list[0];
};

const OFFICE = /\.(doc|docm|dotx?|odt|rtf|txt|md|csv|xlsx?|xlsm|ods|pptx?|pptm|pps|ppsx|odp|key|pages|numbers|pub|wpd|xps)$/i;
export const isOffice = (file: File) => OFFICE.test(file.name);

/* Services this particular file can use.
   Office documents (.doc, .xlsx, .pptx, .odt …) convert only to PDF — never to images.
   RAW/PSD and other camera/design files are images, so they convert to images, not PDF. */
export const servicesForFile = (file: File, kind: FileKind): Service[] => {
  if (kind !== 'server') return services[kind];
  return isOffice(file)
    ? services.server.filter((s) => s.id === 'pdf')
    : services.server.filter((s) => s.id !== 'pdf');
};

export const actionOf = (service: Service): ToolAction => actions.find((a) => a.id === service.actionId)!;
export const optionsFor = (service: Service): ToolOptions => ({ ...defaultOptions, ...service.patch });

export { detectKind };
