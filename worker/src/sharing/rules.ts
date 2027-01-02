/**
 * Every rule of file sharing in one place. The ones people cannot change are constants here and are checked by the
 * server on every request; nothing a browser sends can make them weaker. Amounts that depend on money or on the
 * scanner come from the settings of the site.
 */
import { DAY_MS, int } from '../http.ts';
import policy from '../../../scanner/policy.json';

export const MB = 1024 ** 2;
export const GB = 1024 * MB;

/** A transfer ends at most this long after its last file arrived. The database refuses anything later. */
export const LONGEST_DAYS = 7;
export const LIFETIMES = [1, 3, 7];
export const DOWNLOAD_LIMITS = [1, 3, 5, 10];
export const USUAL_LIMIT = 5;

/** An upload that does not finish is given up after this long. */
export const UPLOAD_MS = DAY_MS;
/** Files that could not be checked within this long are deleted. */
export const CHECK_MS = DAY_MS;
/** After "stop sharing" nothing opens any more; the files themselves are deleted this much later at the latest. */
export const REVOKED_MS = DAY_MS;
/** How long the list still shows a transfer whose files are gone. Names and addresses are removed with the files. */
export const SHOWN_MS = 30 * DAY_MS;
/** How long a sender can see the name of a file that was not shared, next to the reason. */
export const REASON_MS = 7 * DAY_MS;

export const CODE_DIGITS = 8;
export const CODE_MS = 10 * 60_000;
export const CODE_TRIES = 5;
export const CODE_WAIT_MS = 60_000;
export const CODES_HOURLY = 5;
/** Wrong codes for one person in a day, over all their codes, before they have to wait until tomorrow. */
export const WRONG_DAILY = 25;

/** An opened invitation can ask for codes this long; a correct code lets downloads start for OPEN_MS. */
export const SESSION_MS = DAY_MS;
export const OPEN_MS = 15 * 60_000;
/** A download that broke off can be carried on with for this long, without counting again. */
export const RESUME_MS = 12 * 60 * 60_000;
export const MAX_REQUESTS = 400;
/** Bytes one download may use up in all, as a multiple of the file, so that "carrying on" is not a way around the limit. */
export const MAX_REPEATS = 3;

/** Evidence of what happened is kept this long. */
export const EVENTS_MS = 90 * DAY_MS;
export const CASES_MS = 365 * DAY_MS;

/**
 * ClamAV cannot look at more than 2 GB at once, and says nothing when it skips the rest. So a larger file is refused
 * before it is uploaded, whatever the settings say.
 */
const CEILING_MB = 1950;

export const limitsOf = (env: Env) => ({
  /** The largest file the scanner was shown to check completely. */
  fileBytes: Math.min(CEILING_MB, int(env.SHARE_MAX_FILE_MB, 1900)) * MB,
  transferBytes: int(env.SHARE_MAX_TRANSFER_MB, 20 * 1024) * MB,
  files: 20,
  people: 10,
  uploads: 3,
  transfers: 200,
  /** What one sender may have checked in a month, and everyone together in a day. Full means no new uploads; the check itself is never skipped. */
  monthBytes: int(env.SHARE_MONTH_GB, 300) * GB,
  siteDayBytes: int(env.SHARE_SITE_DAY_GB, 500) * GB,
  siteMails: int(env.SHARE_MAIL_DAILY, 2000),
  staleMs: Math.min(7 * 24, int(env.SHARE_STALE_HOURS, 72)) * 60 * 60_000,
});

export type Kind = 'document' | 'image' | 'audio' | 'video' | 'archive';
const TYPES = policy.types as Record<string, { kind: Kind }>;
export const KINDS = Object.entries(TYPES).reduce<Partial<Record<Kind, string[]>>>((all, [ext, { kind }]) => { (all[kind] ??= []).push(ext); return all; }, {});
/** The ending of a name, when files with it may be shared. What is inside is checked by the scanner. */
export function extOf(name: string): string | null {
  const ext = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toLowerCase() ?? '';
  return Object.hasOwn(TYPES, ext) ? ext : null;
}
export const kindOfExt = (ext: string): Kind => TYPES[ext]?.kind ?? 'document';
export const size = (bytes: number) => (bytes >= GB ? `${Math.round((bytes / GB) * 10) / 10} GB` : `${Math.max(1, Math.round(bytes / MB))} MB`);
