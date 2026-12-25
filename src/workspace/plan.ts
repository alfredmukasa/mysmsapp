/** What the free try and the monthly plan include, in words. Used by the pricing and account pages. */
import type { AppConfig } from '../api/client';

const MB = 1024 ** 2;
export const size = (bytes: number) => (bytes >= 1024 ** 3 ? `${Math.round(bytes / 1024 ** 3)} GB` : `${Math.round(bytes / MB)} MB`);
export const minutes = (seconds: number) => `${Math.round(seconds / 60)} minute${seconds >= 90 ? 's' : ''}`;

export const planPoints = (config: AppConfig | null | undefined) => [
  'Video links, downloads and transcripts',
  'Word, Excel, PowerPoint and photo formats',
  `Recordings up to ${size(config?.uploads.maxTranscribeBytes ?? 1024 * MB)}, documents up to ${size(config?.uploads.maxConvertBytes ?? 100 * MB)}`,
  'Cancel any time',
];
export const freePoints = (config: AppConfig | null | undefined) => [
  `One file up to ${size(config?.plan?.freeBytes ?? 25 * MB)}, or one recording up to ${minutes(config?.plan?.freeSeconds ?? 300)}`,
  'Works with every tool',
  'No card needed',
];
