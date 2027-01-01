/**
 * Makes files smaller, each the way that suits it: video, sound, photos and PDFs are saved again, and the
 * rest is squeezed by the ZIP it goes into. Everything runs on the person's own device. A file that would
 * not get clearly smaller, or cannot be read, is left exactly as it is.
 *
 * The same file must come out the same each time. An upload that is taken up again makes its ZIP again
 * and sends only the pieces that differ (see send.ts).
 */
import type { ConversionOptions, OutputFormat, Target } from 'mediabunny';
import { canvasToBlob, newCanvas } from '../workspace/images';

export type Small = {
  name: string;
  data: Blob | ReadableStream<Uint8Array>;
  /** For a stream: when it has been read to the end, or why that was not possible. */
  done?: Promise<unknown>;
  /** How hard the ZIP should squeeze it: 0 when it is tight already. */
  level: 0 | 6;
  how: 'kept' | 'photo' | 'audio' | 'video' | 'pdf';
};
type Tell = (part: number) => void;

const ends = (name: string, list: string) => new RegExp(`\\.(${list})$`, 'i').test(name);
const swap = (name: string, ext: string) => name.replace(/\.[^.]+$/, '') + ext;
const TIGHT = 'zip|7z|rar|gz|tgz|bz2|xz|zst|br|docx|xlsx|pptx|odt|ods|odp|epub|apk|ipa|jar|dmg|jpe?g|png|gif|webp|avif|heic|heif|mp3|m4a|aac|ogg|opus|flac|mp4|mov|m4v|mkv|webm|avi|pdf';
/** Zipping does nothing for these. */
export const isTight = (f: File) => ends(f.name, TIGHT);
const kindOf = (f: File) => (ends(f.name, 'mp4|mov|m4v|mkv|webm|ts|mts') ? 'video' : ends(f.name, 'wav|aiff?|flac|mp3|m4a|aac|ogg') ? 'audio' : ends(f.name, 'jpe?g') ? 'photo' : ends(f.name, 'pdf') ? 'pdf' : 'file');
export const asIs = (f: File): Small => ({ name: f.name, data: f, level: isTight(f) ? 0 : 6, how: 'kept' });
/** A little smaller is not worth a changed file. */
const worth = (made: number, was: number) => made < was * 0.85;
/** More than this does not fit in the memory of most devices at once. */
const IN_MEMORY = 400 * 1024 ** 2;

/** Some phones give an empty picture instead of an error when there is no room for a large one. A photo has no see-through parts; an empty picture has nothing else. */
const drawn = (g: CanvasRenderingContext2D, w: number, h: number) =>
  [[0, 0], [w - 1, 0], [w >> 1, h >> 1], [0, h - 1], [w - 1, h - 1]].every(([x, y]) => g.getImageData(x, y, 1, 1).data[3] === 255);

async function photo(f: File): Promise<Small | null> {
  // The short film inside a moving photo would be lost.
  if (/MotionPhoto|MicroVideo/.test(await f.slice(0, 128 * 1024).text())) return null;
  const bitmap = await createImageBitmap(f, { imageOrientation: 'from-image' });
  try {
    const { canvas, g } = newCanvas(bitmap.width, bitmap.height);
    g.drawImage(bitmap, 0, 0);
    if (!drawn(g, canvas.width, canvas.height)) return null;
    const out = await canvasToBlob(canvas, 'image/jpeg', 0.8);
    canvas.width = 0; // gives its memory back at once
    return worth(out.size, f.size) ? { name: f.name, data: out, level: 0, how: 'photo' } : null;
  } finally { bitmap.close(); }
}

async function pdf(f: File, tell: Tell): Promise<Small | null> {
  // Any change would break a digital signature.
  if (f.size > IN_MEMORY || /\/ByteRange/.test(new TextDecoder('latin1').decode(await f.arrayBuffer()))) return null;
  const { compressPdf } = await import('../workspace/pdf/compress');
  const { bytes } = await compressPdf(f, { level: 'balanced' }, (pct) => tell(pct / 100));
  return bytes && worth(bytes.length, f.size) ? { name: f.name, data: new Blob([bytes as BlobPart], { type: 'application/pdf' }), level: 0, how: 'pdf' } : null;
}

async function media(f: File, tell: Tell, signal?: AbortSignal): Promise<Small | null> {
  const m = await import('mediabunny');
  const input = new m.Input({ source: new m.BlobSource(f), formats: m.ALL_FORMATS });
  const [video, audio, seconds] = [await input.getPrimaryVideoTrack(), await input.getPrimaryAudioTrack(), await input.computeDuration()];
  if (!(seconds > 0)) return null;
  const start = async (format: OutputFormat, target: Target, how: Partial<ConversionOptions>) => {
    const output = new m.Output({ format, target });
    // Without a date of its own the file would hold the time it was made, and come out different each time.
    const job = await m.Conversion.init({ input, output, showWarnings: false, tags: (t) => ({ ...t, creationTime: new Date(f.lastModified) }), ...how });
    if (!job.isValid || job.discardedTracks.some((t) => t.reason !== 'discarded_by_user')) return null; // nothing may go missing
    job.onProgress = tell;
    signal?.addEventListener('abort', () => { void job.cancel(); }, { once: true });
    return job;
  };

  if (!video) {
    const quality = new m.Quality({ bitrate: 192e3 });
    if (!audio || f.size > 4 * IN_MEMORY || (f.size * 8) / seconds < 260e3 || !(await m.canEncodeAudio('aac', { quality }).catch(() => false))) return null;
    const target = new m.BufferTarget();
    const job = await start(new m.Mp4OutputFormat({ fastStart: 'in-memory' }), target, { audio: { codec: 'aac', quality } });
    if (!job) return null;
    await job.execute();
    const out = new Blob([target.buffer!], { type: 'audio/mp4' });
    return worth(out.size, f.size) ? { name: swap(f.name, '.m4a'), data: out, level: 0, how: 'audio' } : null;
  }

  const [width, height] = [await video.getDisplayWidth(), await video.getDisplayHeight()];
  const fps = Math.min(60, (await video.computePacketStats(120)).averagePacketRate || 30);
  const want = Math.max(6e5, Math.round(width * height * fps * 0.08)); // about 5 Mbit a second at 1080p30: looks the same
  if (want > ((f.size * 8) / seconds) * 0.7 || (await video.hasHighDynamicRange())) return null; // tight already, or its colours would change
  const quality = new m.Quality({ bitrate: want });
  if (!(await m.canEncodeVideo('avc', { width, height, quality }).catch(() => false))) return null;
  // Handed on while it is made, so a long video never has to fit in memory.
  const pipe = new TransformStream<{ data: Uint8Array }, Uint8Array>({ transform: (c, out) => out.enqueue(c.data) }, { highWaterMark: 4 }, { highWaterMark: 4 });
  const job = await start(new m.Mp4OutputFormat({ fastStart: 'fragmented' }), new m.StreamTarget(pipe.writable, { chunked: true, chunkSize: 4 * 1024 ** 2 }), { video: { codec: 'avc', quality, forceTranscode: true, hardwareAcceleration: 'prefer-hardware' } });
  return job && { name: swap(f.name, '.mp4'), data: pipe.readable, done: job.execute(), level: 0, how: 'video' };
}

export async function shrink(f: File, tell: Tell = () => undefined, signal?: AbortSignal): Promise<Small> {
  const kind = kindOf(f);
  let out: Small | null = null;
  try {
    out = kind === 'photo' ? await photo(f) : kind === 'pdf' ? await pdf(f, tell) : kind === 'file' ? null : await media(f, tell, signal);
  } catch { signal?.throwIfAborted(); } // damaged, locked or unknown inside: it goes as it is
  signal?.throwIfAborted();
  return out ?? asIs(f);
}
