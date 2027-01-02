/** What each plan includes, in words. Used by the pricing and account pages. */
import type { AppConfig, TierId } from '../api/client';

const MB = 1024 ** 2;
const GB = 1024 ** 3;
export const size = (bytes: number) => {
  if (bytes >= GB) return `${Number((bytes / GB).toFixed(bytes % GB ? 1 : 0))} GB`;
  if (bytes >= MB) return `${Number((bytes / MB).toFixed(bytes < 10 * MB && bytes % MB ? 1 : 0))} MB`;
  return bytes ? `${Math.max(1, Math.round(bytes / 1024))} KB` : '0 MB';
};
export const minutes = (seconds: number) => `${Math.round(seconds / 60)} minute${seconds >= 90 ? 's' : ''}`;
export const keptFor = (hours: number) => (hours <= 24 ? `${hours} hours` : `${Math.round(hours / 24)} days`);
export const money = (cents: number) => `$${cents % 100 ? (cents / 100).toFixed(2) : cents / 100}`;

export type Tier = TierId;
export const TIER_NAME: Record<Tier, string> = { free: 'Free', monthly: 'Monthly', max: 'Max', premium: 'Premium' };
/** From the smallest plan to the largest. */
export const RANK: Record<Tier, number> = { free: 0, monthly: 1, max: 2, premium: 3 };

/** Sharing files is for Premium, and only there where it is switched on. */
const sharePoints = (config: AppConfig | null | undefined) => {
  const rules = config?.sharing; const bytes = config?.plan?.tiers?.premium?.shareBytes;
  return rules && bytes ? ['Share files privately, with the people you invite', `Files up to ${size(rules.fileBytes)} each, ${size(bytes)} shared at a time`, 'Every file checked for malware'] : [];
};
const storageLine = (config: AppConfig | null | undefined, tier: Tier) => {
  const t = config?.plan?.tiers?.[tier];
  return t ? [`${size(t.storageBytes)} of storage, files kept ${keptFor(t.keepHours)}`] : [];
};

export const planPoints = (config: AppConfig | null | undefined) => [
  ...storageLine(config, 'monthly'),
  'Video links, downloads and transcripts',
  'Word, Excel, PowerPoint and photo formats',
  `Recordings up to ${size(config?.uploads.maxTranscribeBytes ?? GB)}, documents up to ${size(config?.plan?.tiers?.monthly.convertBytes ?? config?.uploads.maxConvertBytes ?? 100 * MB)}`,
  'Cancel any time',
];
export const maxPoints = (config: AppConfig | null | undefined) => [
  ...storageLine(config, 'max'),
  'Everything in the monthly plan',
  `Any single file up to ${size(config?.plan?.tiers?.max?.fileBytes ?? GB)}`,
  'Cancel any time',
];
export const premiumPoints = (config: AppConfig | null | undefined) => [
  ...sharePoints(config),
  'Everything in Max',
  'Cancel any time',
];
export const freePoints = (config: AppConfig | null | undefined) => [
  ...storageLine(config, 'free'),
  `One file up to ${size(config?.plan?.freeBytes ?? 25 * MB)}, or one recording up to ${minutes(config?.plan?.freeSeconds ?? 300)}`,
  'Works with every tool',
  'No card needed',
];
