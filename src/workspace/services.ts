import { actions, detectKind, defaultOptions, type FileKind, type ToolAction, type ToolOptions } from './toolActions';

export type Target = 'jpg' | 'png' | 'webp' | 'pdf' | 'txt' | 'word' | 'excel' | 'csv';
export const targets: { id: Target; label: string }[] = [
  { id: 'jpg', label: 'JPG' },
  { id: 'png', label: 'PNG' },
  { id: 'webp', label: 'WebP' },
  { id: 'pdf', label: 'PDF' },
  { id: 'word', label: 'Word' },
  { id: 'excel', label: 'Excel' },
  { id: 'csv', label: 'CSV' },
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
    // One editor, opened at three places. What was chosen in one stays when another is opened.
    { id: 'resize', label: 'Resize', actionId: 'edit', patch: { tab: 'resize', quality: 0.92 } },
    { id: 'crop', label: 'Crop', actionId: 'edit', patch: { tab: 'crop', quality: 0.92 } },
    { id: 'rotate', label: 'Rotate', actionId: 'edit', patch: { tab: 'rotate', quality: 0.92 } },
  ],
  // Documents never become images — only other document formats.
  pdf: [
    { id: 'word', label: 'Word', actionId: 'to-word' },
    { id: 'excel', label: 'Excel', actionId: 'pdf-to-excel' },
    { id: 'txt', label: 'Text', actionId: 'to-text' },
    { id: 'compress', label: 'Compress', actionId: 'compress' },
    { id: 'split', label: 'Split', actionId: 'split' },
  ],
  docx: [
    { id: 'pdf', label: 'PDF', actionId: 'word-to-pdf' },
    { id: 'excel', label: 'Excel', actionId: 'word-to-excel' },
    { id: 'txt', label: 'Text', actionId: 'word-to-text' },
  ],
  sheet: [
    { id: 'pdf', label: 'PDF', actionId: 'sheet-to-pdf' },
    { id: 'word', label: 'Word', actionId: 'sheet-to-word' },
    { id: 'excel', label: 'Excel', actionId: 'sheet-to-excel' },
    { id: 'csv', label: 'CSV', actionId: 'sheet-to-csv' },
  ],
  mail: [
    { id: 'pdf', label: 'PDF', actionId: 'mail-to-pdf' },
    { id: 'word', label: 'Word', actionId: 'mail-to-word' },
    { id: 'txt', label: 'Text', actionId: 'mail-to-text' },
  ],
  server: [
    { id: 'jpg', label: 'JPG', actionId: 'server-convert', patch: jpg },
    { id: 'png', label: 'PNG', actionId: 'server-convert', patch: png },
    { id: 'webp', label: 'WebP', actionId: 'server-convert', patch: webp },
    { id: 'pdf', label: 'PDF', actionId: 'server-convert', patch: pdf },
  ],
};

/** The job someone chose for a file. Nothing when they have not chosen yet. */
export const serviceFor = (kind: FileKind, id: string): Service | undefined => services[kind].find((s) => s.id === id);

/** The job a new file starts with: the one asked for, or the only one there is. Otherwise the person chooses. */
export const firstService = (file: File, kind: FileKind, want: string): Service | undefined => {
  const list = servicesForFile(file, kind);
  return list.find((s) => s.id === want) ?? (list.length === 1 ? list[0] : undefined);
};

const OFFICE = /\.(doc|docm|dotx?|odt|rtf|txt|md|xls|xlsb|ods|pptx?|pptm|pps|ppsx|odp|key|pages|numbers|pub|wpd|xps)$/i;
export const isOffice = (file: File) => OFFICE.test(file.name);

/* Services this particular file can use.
   Office documents (.doc, .xlsx, .pptx, .odt …) convert only to PDF — never to images.
   RAW/PSD and other camera/design files are images, so they convert to images, not PDF. */
export const servicesForFile = (file: File, kind: FileKind): Service[] => {
  // A spreadsheet is not offered what it already is.
  if (kind === 'sheet') return services.sheet.filter((s) => s.id !== (/\.(csv|tsv)$/i.test(file.name) ? 'csv' : 'excel'));
  if (kind !== 'server') return services[kind];
  return isOffice(file)
    ? services.server.filter((s) => s.id === 'pdf')
    : services.server.filter((s) => s.id !== 'pdf');
};

export const actionOf = (service: Service): ToolAction => actions.find((a) => a.id === service.actionId)!;
export const optionsFor = (service?: Service): ToolOptions => ({ ...defaultOptions, ...service?.patch });
export const isEdit = (service?: Service) => service?.actionId === 'edit';
/** The settings to start with when a file is given another service. */
export const switchTo = (service: Service, from: Service | undefined, now: ToolOptions): ToolOptions => (isEdit(service) && isEdit(from) ? { ...now, tab: service.id as ToolOptions['tab'] } : optionsFor(service));

/** What stands between a file and its job, or nothing when it can start. */
export const missing = (service: Service | undefined, options: ToolOptions): string => (service ? actionOf(service).problem?.(options) ?? '' : 'Choose what to do with it first.');

export { detectKind };
