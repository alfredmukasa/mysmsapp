import React, { DragEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  AlignLeft, Copy, Download, FileDown, FileText, Globe,
  Link2, Play, Plus, RotateCcw, X,
} from 'lucide-react';
import type { IconType } from 'react-icons';
import {
  SiYoutube, SiInstagram, SiFacebook, SiTiktok, SiX, SiVimeo, SiTwitch,
  SiDailymotion, SiReddit, SiSoundcloud,
} from 'react-icons/si';
import { jsPDF } from 'jspdf';
import { API_BASE_URL } from '../apiConfig';
import { Link } from 'react-router-dom';
import { withNext } from '../workspace/account';
import { ApiProblem, cancelJob, getConfig, needsAccount, postWhenFree, problem, temporary, transcribe, uploadFile, useConfig, type Progress } from '../api/client';
import { saveFinished } from '../api/saving';
import { noteDone } from '../workspace/activity';
import { clock as fmt } from '../workspace/clock';
import { DropArt } from '../workspace/DropArt';
import { DropBox } from '../workspace/DropBox';
import { useTouch } from '../workspace/useDrop';
import { AddFrom } from '../workspace/AddFrom';
import { YourFiles } from '../workspace/YourFiles';
import { WorkCard, type Work } from '../workspace/WorkCard';
import { saveSession, loadSession, clearSession, saveLocal, loadLocal, clearLocal, onSessionReset } from '../workspace/session';

// Sites with a recognisable brand icon; anything else falls back to a globe.
type Brand = { match: RegExp; Icon: IconType; color: string; label: string };
const BRANDS: Brand[] = [
  { match: /youtu/i, Icon: SiYoutube, color: '#FF0000', label: 'YouTube' },
  { match: /tiktok/i, Icon: SiTiktok, color: 'var(--ink)', label: 'TikTok' },
  { match: /instagram/i, Icon: SiInstagram, color: '#E4405F', label: 'Instagram' },
  { match: /facebook|fb\b/i, Icon: SiFacebook, color: '#1877F2', label: 'Facebook' },
  { match: /twitter|(^|[^a-z])x([^a-z]|$)/i, Icon: SiX, color: 'var(--ink)', label: 'X' },
  { match: /vimeo/i, Icon: SiVimeo, color: '#1AB7EA', label: 'Vimeo' },
  { match: /twitch/i, Icon: SiTwitch, color: '#9146FF', label: 'Twitch' },
  { match: /dailymotion/i, Icon: SiDailymotion, color: '#0A84FF', label: 'Dailymotion' },
  { match: /reddit/i, Icon: SiReddit, color: '#FF4500', label: 'Reddit' },
  { match: /soundcloud/i, Icon: SiSoundcloud, color: '#FF5500', label: 'SoundCloud' },
];
// Icons shown on the start screen as a hint of what works.
/** The folders of this page. */
const OWN: React.ComponentProps<typeof YourFiles>['only'] = ['video', 'transcript'];
const POPULAR = BRANDS.slice(0, 7);
const brandFor = (s: string) => BRANDS.find((b) => b.match.test(s || ''));

const saveBlob = (blob: Blob, name: string) => {
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
};

const MB = 1024 * 1024;
// Largest file accepted for transcription when the server does not say.
const FALLBACK_MAX_BYTES = 100 * MB;

// A failed fetch() throws a TypeError ("Failed to fetch") when the server is
// unreachable — turn that into a clear, actionable message.

const netMsg = (e: unknown, fallback: string) => {
  if (e instanceof TypeError) return 'Couldn’t reach the video server. Please check your connection and try again.';
  if (e instanceof Error) return e.message;
  return fallback;
};

type Quality = { id: string; label: string };
type Info = {
  title: string;
  uploader?: string;
  durationSec: number;
  thumbnail?: string;
  source: string;
  qualities: Quality[];
};
/** `part` is the piece of the recording it came in, up to 30 seconds long. `fresh` is set on text that arrives while you watch: its place in
 *  the part, so sentences fade in one after another. Restored text is just there. */
type Segment = { start: number; end: number; text: string; part?: number; fresh?: number };
const settled = (segments: Segment[]): Segment[] => segments.map((s) => ({ ...s, fresh: undefined }));
type Transcript = {
  title: string; source: string; segments: Segment[]; text: string;
  /** Parts are still arriving. */
  live?: boolean;
  /** Why it ended early. What had arrived by then is kept. */
  stopped?: string;
  done?: number; total?: number;
};
type SavedJob = { id: string; title: string; source: string; startedAt?: number };

const STEPS: Record<string, string> = {
  queued: 'Waiting for a free slot',
  upload: 'Uploading',
  fetch: 'Getting the audio',
  extract: 'Preparing the audio',
  model: 'Loading the speech model',
  transcribe: 'Transcribing',
  reconnect: 'Connection lost. Trying again',
};

/** What the progress card says for one report from the server. */
const toWork = (p: Progress, startedAt: number): Work => {
  const { done = 0, total = 0 } = p;
  const talking = p.phase === 'transcribe';
  const ending = talking && total > 0 && done >= total;
  // Until the first part is back there is nothing to measure.
  const measured = p.phase === 'upload' || p.phase === 'model' || (talking && (p.pct ?? 0) > 0);
  return {
    state: 'running', step: p.phase, startedAt,
    label: ending ? 'Finishing' : STEPS[p.phase] ?? 'Working',
    note: talking && total > 0 && !ending ? `Part ${done + 1} of ${total}` : undefined,
    pct: measured ? p.pct ?? 0 : null,
    stride: talking && total > 0 ? 100 / total : 0,
  };
};

/** How much of the recording a stopped transcript covers, in words. */
const coverage = (t: Transcript) => (!t.done || !t.total ? 'only the start of the recording' : t.done === 1 ? `the first part of ${t.total}` : `the first ${t.done} of ${t.total} parts`);

const prettyBytes = (n: number) => {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
};

/** Grey lines where the next sentences will be. */
const Skeleton = ({ lines }: { lines: number }) => (
  <div className="vt-skeleton" aria-hidden="true">
    {Array.from({ length: lines }, (_, i) => <span key={i} style={{ width: `${[92, 74, 86, 63, 80][i % 5]}%`, animationDelay: `${i * 120}ms` }} />)}
  </div>
);

const VideoDownload = () => {
  const [url, setUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [info, setInfo] = useState<Info | null>(null);
  const [quality, setQuality] = useState('best');
  const [probing, setProbing] = useState(false);
  const [probeStart, setProbeStart] = useState(0);
  const [notice, setNotice] = useState('');
  const [dragging, setDragging] = useState(false);
  const [showPicker, setShowPicker] = useState(true);

  const [saving, setSaving] = useState<Work | null>(null);
  const downloading = saving?.state === 'running';
  const [savedSize, setSavedSize] = useState<number | null>(null);

  const [work, setWork] = useState<Work | null>(null);
  const transcribing = work?.state === 'running';
  const [transcript, setTranscript] = useState<Transcript | null>(null);

  // A transcription picked up after a refresh, when the file itself is no longer loaded.
  const [resumed, setResumed] = useState<{ title: string; source: string } | null>(null);
  const config = useConfig();

  const fileInput = useRef<HTMLInputElement>(null);
  const lastProbed = useRef('');
  const didRestore = useRef(false);
  const localUrl = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file]);
  useEffect(() => () => { if (localUrl) URL.revokeObjectURL(localUrl); }, [localUrl]);

  /* ---- keep the session across navigation; clear after 30 min idle ---- */
  useEffect(() => {
    type Snap = { url: string; file?: File | null; info: Info | null; quality: string; transcript: Transcript | null; savedSize: number | null; resumed?: { title: string; source: string } | null };
    const snap = loadSession<Snap>('video.state') ?? loadLocal<Snap>('video.state');
    if (snap) {
      if (snap.url) setUrl(snap.url);
      if (snap.file) setFile(snap.file);
      if (snap.info) setInfo(snap.info);
      if (snap.quality) setQuality(snap.quality);
      if (snap.transcript) {
        const { live, ...t } = snap.transcript;
        const segments = settled(t.segments);
        // Still arriving when it was saved: either the job is picked up again below, or this is all there is.
        if (live && !loadLocal('video.job')) setTranscript({ ...t, segments, stopped: 'The page was closed before the end.' });
        else setTranscript({ ...t, segments, ...(live ? { live } : {}) });
      }
      if (typeof snap.savedSize === 'number') setSavedSize(snap.savedSize);
      if (snap.resumed) setResumed(snap.resumed);
      if (snap.info || snap.file || snap.resumed) { setShowPicker(false); lastProbed.current = (snap.url || '').trim(); }
    }
    didRestore.current = true;
  }, []);

  useEffect(() => {
    if (!didRestore.current) return;
    if (info || file || transcript) {
      saveSession('video.state', { url, file, info, quality, transcript, savedSize, resumed });
      if (file) clearLocal('video.state');
      else saveLocal('video.state', { url, info, quality, transcript, savedSize, resumed });
    } else {
      clearSession('video.state');
      clearLocal('video.state');
    }
  }, [url, file, info, quality, transcript, savedSize, resumed]);

  useEffect(() => onSessionReset(() => {
    setUrl(''); setFile(null); setInfo(null); setQuality('best');
    setTranscript(null); setSavedSize(null); setWork(null); setSaving(null); setResumed(null); setShowPicker(true);
    lastProbed.current = '';
  }), []);

  const hasSource = Boolean(info || file || resumed);

  const resetAll = () => {
    cancelTranscribe(); setResumed(null);
    setUrl(''); setFile(null); setInfo(null); setQuality('best');
    setNotice(''); setSavedSize(null); setSaving(null); setWork(null); setTranscript(null);
    setShowPicker(true);
  };

  /* ---------- load a URL ---------- */
  const probe = async (event?: FormEvent) => {
    event?.preventDefault();
    const link = url.trim();
    if (!/^https?:\/\//i.test(link)) { setNotice('Paste a full video link (https://…).'); return; }
    lastProbed.current = link;
    setProbing(true); setProbeStart(Date.now()); setNotice(''); setInfo(null); setFile(null); setSavedSize(null); setTranscript(null);
    try {
      const res = await postWhenFree('/media/info', {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: link }),
      });
      if (!res.ok) throw await problem(res, 'Could not read that link.');
      const data = await res.json();
      setInfo(data);
      setQuality(data.qualities?.[0]?.id ?? 'best');
      setShowPicker(false);
    } catch (e) {
      if (!needsAccount(e)) setNotice(netMsg(e, 'Could not read that link.'));
    } finally {
      setProbing(false);
    }
  };

  // Auto-load: as soon as a complete link is pasted/typed, fetch it (debounced).
  useEffect(() => {
    const link = url.trim();
    if (file || info || probing) return;
    if (!/^https?:\/\/\S+\.\S+/i.test(link)) return;   // looks like a real URL
    if (link === lastProbed.current) return;            // don't re-probe the same one
    const id = window.setTimeout(() => { probe(); }, 650);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, file, info, probing]);

  const touch = useTouch();
  /* ---------- pick / drop a local file ---------- */
  const takeFile = (f: File) => {
    // The limit is not known until the settings arrive; the server checks the size again before an upload.
    const max = config === undefined ? Infinity : config?.uploads.maxTranscribeBytes ?? FALLBACK_MAX_BYTES;
    if (f.size > max) {
      setNotice(`That file is ${prettyBytes(f.size)}. Please choose one under ${Math.round(max / MB)} MB, or paste a link instead.`);
      return;
    }
    cancelTranscribe(); setResumed(null);
    setFile(f); setInfo(null); setUrl(''); setNotice(''); setSavedSize(null); setSaving(null); setWork(null); setTranscript(null);
    setQuality('best'); setShowPicker(false);
  };

  const onDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault(); setDragging(false);
    const dropped = Array.from(e.dataTransfer.files ?? []).find((f) => f.type.startsWith('video/') || f.type.startsWith('audio/'));
    if (dropped) { takeFile(dropped); return; }
    const link = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    if (link) { setUrl(link.trim()); setFile(null); }
  };

  /* ---------- download ---------- */
  const doDownload = async () => {
    if (!info) return;
    const startedAt = Date.now();
    const base: Work = { state: 'running', step: 'prepare', label: 'Getting the video ready', pct: null, startedAt };
    setSaving(base); setNotice(''); setSavedSize(null);
    try {
      const res = await postWhenFree('/media/download', {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim(), quality, title: info.title }),
      });
      if (!res.ok || !res.body) {
        throw await problem(res, 'Download failed.');
      }
      const size = Number(res.headers.get('content-length')) || 0;
      const reader = res.body.getReader();
      const chunks: BlobPart[] = [];
      let got = 0;
      let last = -1;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); got += value.byteLength;
        const pct = size ? Math.min(100, Math.floor((got / size) * 100)) : null;
        const mark = pct ?? Math.floor(got / MB);
        if (mark !== last) {
          last = mark;
          setSaving({ ...base, step: 'save', label: 'Downloading', pct, note: size ? `${prettyBytes(got)} of ${prettyBytes(size)}` : prettyBytes(got) });
        }
      }
      const blob = new Blob(chunks, { type: res.headers.get('content-type') || 'application/octet-stream' });
      const ext = quality === 'audio' ? 'mp3' : 'mp4';
      const name = `${info.title.replace(/[^\w\s.-]/g, '').trim() || 'video'}.${ext}`;
      saveBlob(blob, name);
      void saveFinished([{ name, blob }], 'video');
      void noteDone('video', quality === 'audio' ? 'Audio saved' : 'Video saved', name, [{ blob }]);
      setSavedSize(blob.size);
      setSaving({ ...base, state: 'done', step: 'save', label: 'Saved', note: prettyBytes(blob.size), pct: 100 });
    } catch (e) {
      setSaving((w) => ({ ...(w ?? base), state: 'error', label: 'Did not download', note: netMsg(e, 'Download failed.') }));
    }
  };

  /* ---------- transcribe (SSE over fetch) ---------- */
  type Result = { text: string; segments: Segment[] };
  type Run = { abort: AbortController; jobId: string; leaving: boolean; durable: boolean };
  const run = useRef<Run | null>(null);

  // A job belongs to the server once it starts: leaving or refreshing the page only stops
  // watching it, and this picks it up again. Only Cancel (or changing the video) ends it.
  // Finished parts are shown as they come in, and stay if the rest never does.
  const follow = async (
    begin: (r: Run, on: { onProgress: (p: Progress) => void; onPart: (n: number, segments: unknown[]) => void }) => Promise<Result>,
    { title, source, startedAt, earlier = [] }: { title: string; source: string; startedAt: number; earlier?: Segment[] },
  ) => {
    const mine: Run = { abort: new AbortController(), jobId: '', leaving: false, durable: false };
    run.current = mine;
    const parts = new Map<number, Segment[]>();
    for (const seg of earlier) if (seg.part !== undefined) parts.set(seg.part, [...(parts.get(seg.part) ?? []), seg]);
    const soFar = () => [...parts.keys()].sort((x, y) => x - y).flatMap((n) => parts.get(n) ?? []);
    let begun = false;
    let total = 0;
    if (!earlier.length) setTranscript(null);
    setNotice('');
    setWork({ state: 'running', step: 'start', label: 'Starting', pct: null, startedAt });
    const on = {
      onProgress: (p: Progress) => {
        if (run.current !== mine) return;
        begun = true;
        if (p.total && p.total !== total) {
          total = p.total;
          setTranscript((t) => (t?.live ? { ...t, total } : t)); // after a refresh the text can be here before the count
        }
        setWork(toWork(p, startedAt));
      },
      onPart: (n: number, raw: unknown[]) => {
        if (run.current !== mine) return;
        const known = parts.has(n); // sent again after a reconnect
        parts.set(n, (raw as Segment[]).map((seg, i) => ({ ...seg, part: n, fresh: known ? undefined : i + 1 })));
        const segments = soFar();
        if (segments.length) setTranscript({ title, source, segments, text: segments.map((seg) => seg.text).join(' '), live: true, done: parts.size, total });
      },
    };
    try {
      const result = await begin(mine, on);
      clearLocal('video.job');
      if (run.current !== mine) return;
      const heard = result.segments ?? [];
      if (!heard.length) { setTranscript(null); throw new ApiProblem('Nobody seems to be talking in this recording.', 422, 'silent'); }
      // The last part often comes only with the result. Lines already on the page stay as they are.
      const seen = new Map<number, number>();
      const segments = heard.map((seg) => {
        if (seg.part === undefined) return seg;
        const nth = seen.get(seg.part) ?? 0;
        seen.set(seg.part, nth + 1);
        return parts.get(seg.part)?.[nth] ?? { ...seg, fresh: nth + 1 };
      });
      setTranscript({ title, source, segments, text: result.text });
      const written = mdFile({ title, source, segments, text: result.text });
      void saveFinished([written], 'transcript');
      void noteDone('video', 'Transcript', title || written.name, [written]);
      setWork({ state: 'done', step: 'transcribe', label: 'Transcript ready', note: `Finished in ${fmt((Date.now() - startedAt) / 1000)}`, pct: 100, startedAt });
    } catch (e) {
      if (mine.abort.signal.aborted) return;
      const dropped = temporary(e) && !(e instanceof ApiProblem);
      const kept = temporary(e) && Boolean(mine.jobId); // the job may still be running, so it can be picked up again
      if (!kept) clearLocal('video.job');
      if (run.current !== mine) return;
      const message = dropped && begun
        ? `The connection was lost. Try again to ${kept ? 'carry on' : 'start over'}.`
        : netMsg(e, 'Something went wrong. Try again.');
      setTranscript((t) => (t?.live ? { ...t, live: false, stopped: message } : t));
      setWork((w) => ({ state: 'error', step: w?.step ?? '', label: e instanceof ApiProblem && e.code === 'silent' ? 'No speech found' : begun ? 'Did not finish' : 'Could not start', note: message, pct: w?.pct ?? null, startedAt }));
    } finally {
      if (run.current === mine) run.current = null;
    }
  };

  const doTranscribe = () => {
    if (!hasSource || transcribing || (!file && !info)) return;
    const title = info?.title || file?.name || 'Transcript';
    const source = info?.source || 'Local file';
    const startedAt = Date.now();
    void follow(async (mine, on) => {
      const { signal } = mine.abort;
      const sessions = (await getConfig())?.uploads.sessions;
      mine.durable = Boolean(sessions);
      let init: RequestInit;
      if (file && !sessions) {
        const fd = new FormData();
        fd.append('file', file);
        init = { body: fd };
      } else {
        const input = file
          ? { uploadId: await uploadFile(file, 'transcribe', { signal, keepOnAbort: () => mine.leaving, onProgress: (pct) => on.onProgress({ phase: 'upload', pct }) }) }
          : { url: url.trim() };
        init = { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) };
      }
      const onJob = (id: string) => { mine.jobId = id; saveLocal('video.job', { id, title, source, startedAt }); };
      return transcribe<Result>({ init }, { onJob, ...on }, signal);
    }, { title, source, startedAt });
  };

  const pickUp = (job: SavedJob, earlier?: Segment[]) => {
    void follow((mine, on) => { mine.jobId = job.id; mine.durable = true; return transcribe<Result>({ jobId: job.id }, on, mine.abort.signal); },
      { title: job.title, source: job.source, startedAt: job.startedAt ?? Date.now(), earlier });
  };

  const tryAgain = () => {
    const job = loadLocal<SavedJob>('video.job');
    if (job) pickUp(job, transcript?.segments);
    else doTranscribe();
  };
  // After a refresh the file is gone, so only a job that is still on the server can be tried again.
  const canTry = Boolean(file || info || loadLocal('video.job'));

  const cancelTranscribe = () => {
    const current = run.current;
    run.current = null;
    setWork(null);
    setTranscript((t) => (t?.live ? { ...t, live: false, stopped: 'You cancelled it.' } : t));
    // Also ends a job that was left behind when the connection was lost.
    const id = current?.jobId || loadLocal<SavedJob>('video.job')?.id;
    clearLocal('video.job');
    current?.abort.abort();
    if (id) cancelJob(id).catch((e) => { if (temporary(e)) setNotice('Couldn’t reach the server to cancel. The transcription may still be running.'); });
  };

  // Pick up a job that was running when the page was left or refreshed.
  useEffect(() => {
    const job = loadLocal<SavedJob>('video.job');
    if (job && !run.current) {
      const snap = loadSession<{ transcript?: Transcript }>('video.state') ?? loadLocal<{ transcript?: Transcript }>('video.state');
      setResumed({ title: job.title, source: job.source }); setShowPicker(false);
      pickUp(job, settled(snap?.transcript?.segments ?? []));
    }
    return () => {
      const r = run.current;
      if (!r) return;
      if (r.jobId) { r.leaving = true; r.abort.abort(); run.current = null; return; }
      if (r.durable) return; // still uploading: the job starts, and is picked up on return
      // Without a job to come back to, stop the server and keep what has arrived.
      r.abort.abort(); run.current = null;
      const snap = loadSession<{ transcript?: Transcript }>('video.state');
      if (snap?.transcript?.live) saveSession('video.state', { ...snap, transcript: { ...snap.transcript, live: false, stopped: 'You left the page before the end.' } });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- keep the newest part in view, unless the reader has scrolled up ---------- */
  const doc = useRef<HTMLDivElement>(null);
  const reading = useRef({ stay: true, top: 0, following: false });
  const onDocScroll = () => {
    const el = doc.current;
    if (!el) return;
    if (el.scrollTop < reading.current.top - 2 && el.scrollHeight - el.scrollTop - el.clientHeight > 2) reading.current.stay = false;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 40) reading.current.stay = true;
    reading.current.top = el.scrollTop;
  };
  const said = transcript?.segments ?? [];
  const split = (transcript?.total ?? 0) > 1 || Boolean(said[said.length - 1]?.part); // one part needs no heading
  const ended = Boolean(transcript?.stopped); // brings the note about it into view
  const arrived = said[said.length - 1]?.fresh ? said.length : 0; // counts the last part too, which comes with the end
  useEffect(() => {
    const el = doc.current;
    if (!el || !(arrived || ended) || !reading.current.stay) return;
    if (ended && !reading.current.following) return; // restored text starts at the top
    reading.current.following = true;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: el.scrollHeight, behavior: calm ? 'auto' : 'smooth' });
  }, [arrived, ended]);
  useEffect(() => { if (transcribing) reading.current = { stay: true, top: 0, following: false }; }, [transcribing]);
  // The panel changes height with the controls beside it; keep the last line where it was.
  useEffect(() => {
    const el = doc.current;
    if (!el) return undefined;
    const watch = new ResizeObserver(() => { if (reading.current.following && reading.current.stay) el.scrollTop = el.scrollHeight; });
    watch.observe(el);
    return () => watch.disconnect();
  }, [hasSource]);

  /* ---------- exports ---------- */
  const buildMd = (t: Transcript) => {
    const head = `# ${t.title}\n\n_Source: ${t.source}_\n\n${t.stopped ? `_Not finished: this is ${coverage(t)}._\n\n` : ''}`;
    const body = t.segments.map((s) => `**[${fmt(s.start)}]** ${s.text}`).join('\n\n');
    return head + body + '\n';
  };

  const copyText = async () => {
    if (!transcript) return;
    await navigator.clipboard.writeText(transcript.segments.map((s) => `[${fmt(s.start)}] ${s.text}`).join('\n'));
    setNotice('Transcript copied.');
    window.setTimeout(() => setNotice(''), 1800);
  };

  const mdFile = (t: Transcript) => ({ name: `${(t.title || 'transcript').replace(/[^\w\s.-]/g, '').trim() || 'transcript'}.md`, blob: new Blob([buildMd(t)], { type: 'text/markdown;charset=utf-8' }) });
  const downloadMd = () => {
    if (!transcript) return;
    const { name, blob } = mdFile(transcript);
    saveBlob(blob, name);
  };

  const downloadPdf = () => {
    if (!transcript) return;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const M = 56;
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const timeW = 48;
    const textX = M + timeW + 10;
    const textW = pageW - textX - M;
    let y = M;

    doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(17, 17, 17);
    doc.text(doc.splitTextToSize(transcript.title, pageW - M * 2), M, y);
    y += 22;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(120, 120, 120);
    doc.text(`Source: ${transcript.source}`, M, y);
    if (transcript.stopped) { y += 14; doc.text(`Not finished: this is ${coverage(transcript)}.`, M, y); }
    y += 24;

    for (const seg of transcript.segments) {
      const lines: string[] = doc.splitTextToSize(seg.text, textW);
      const blockH = lines.length * 14 + 8;
      if (y + blockH > pageH - M) { doc.addPage(); y = M; }
      doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(140, 140, 140);
      doc.text(fmt(seg.start), M, y + 1);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.setTextColor(20, 20, 20);
      doc.text(lines, textX, y);
      y += blockH;
    }
    const name = `${(transcript.title || 'transcript').replace(/[^\w\s.-]/g, '').trim() || 'transcript'}.pdf`;
    doc.save(name);
  };

  const streamSrc = info ? `${API_BASE_URL}/media/stream?url=${encodeURIComponent(url.trim())}&q=${encodeURIComponent(quality === 'audio' ? 'best' : quality)}` : '';
  const playSrc = file ? localUrl : streamSrc;

  return (
    <MotionConfig reducedMotion="user">
    <main
      className="ws"
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <AnimatePresence>
        {dragging && (
          <motion.div className="ws-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <DropArt name="video" />
            <strong>Drop a video or link</strong>
          </motion.div>
        )}
      </AnimatePresence>

      <input
        ref={fileInput}
        type="file"
        accept="video/*,audio/*"
        hidden
        onChange={(e) => { if (e.target.files?.[0]) takeFile(e.target.files[0]); e.target.value = ''; }}
      />

      <header className="ws-hero is-compact">
        <div className="ws-hero-copy">
          <h1>Video Studio</h1>
          <p>Paste a link or drop a file — play, download, or transcribe it with timestamps.</p>
        </div>
      </header>

      {config?.hosted && config.signIn === false && (
        <p className="ws-notice is-info" role="note">Links, downloads and transcripts aren’t switched on yet. You can still open a video from your device and play it here.</p>
      )}
      {config?.signIn && !config.user && (
        <p className="ws-notice is-info" role="note"><Link to={withNext('/signin', '/video-downloader')}>Sign in</Link> to open links, download and transcribe. Your first one is free.</p>
      )}
      {notice && <p className="ws-notice" role="status">{notice}</p>}

      {!hasSource && showPicker && (
        <div className="ws-grid is-start"><DropBox art="video" label="Add a video" title={touch ? 'Choose a video' : 'Drop a video here'} hint="or paste a link below" action={<AddFrom label="Add video" plain noLink only={/\.(mp4|m4v|mov|webm|mkv|avi|mpe?g|3gp|ogv|mp3|m4a|aac|wav|flac|ogg|oga|opus)$/i} onPick={() => fileInput.current?.click()} onFiles={([f]) => { if (f) takeFile(f); }} />} below={<div className="vt-start">
          <form className="vt-urlform" onSubmit={probe}>
            <span className="vt-urlin">
              <Link2 size={16} strokeWidth={1.7} />
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="Paste a link — it loads automatically"
                aria-label="Video link"
              />
            </span>
            <button type="submit" className="ws-btn is-plain" disabled={probing}>
              {probing ? 'Reading…' : 'Load'}
            </button>
          </form>
          <AnimatePresence>
            {probing && (
              <WorkCard key="probe" icon={<Link2 size={17} />} work={{ state: 'running', step: 'probe', label: 'Reading the link', pct: null, startedAt: probeStart }} />
            )}
          </AnimatePresence>

          <div className="vt-works" aria-label="Supported sites">
            <span className="vt-works-cap">Works with</span>
            {POPULAR.map(({ Icon, color, label }) => (
              <span className="vt-chip" key={label} title={label}><Icon size={16} color={color} /></span>
            ))}
            <span className="vt-chip vt-chip-more" title="and many more sites"><Globe size={15} /> +more</span>
          </div>

          <p className="vt-hint">Only download videos you have the right to use.</p>
        </div>} /><YourFiles only={OWN} /></div>
      )}

      {hasSource && (
        <div className="vt-grid">
          {/* ---------- left: preview + actions ---------- */}
          <section className="vt-left" aria-label="Video">
            <div className="vt-left-head">
              <strong className="vt-src">
                {file || resumed?.source === 'Local file'
                  ? <><FileText size={15} /> Local file</>
                  : (() => { const b = brandFor(info?.source || resumed?.source || ''); return b
                      ? <><b.Icon size={15} color={b.color} /> {b.label}</>
                      : <><Globe size={15} /> {info?.source || resumed?.source || 'Web'}</>; })()}
              </strong>
              <button type="button" className="ws-ghost" onClick={resetAll}>
                <Plus size={15} /> Change video
              </button>
            </div>

            <div className="vt-player">
              {playSrc
                ? <video key={playSrc} src={playSrc} controls poster={info?.thumbnail || undefined} preload="metadata" />
                : <div className="vt-player-empty"><Play size={22} /></div>}
            </div>

            <div className="vt-info">
              <div className="vt-meta">
                <h2>{info?.title || file?.name || resumed?.title}</h2>
                <p>
                  {info?.uploader ? `${info.uploader} · ` : ''}
                  {info?.durationSec ? fmt(info.durationSec) : (file ? prettyBytes(file.size) : '')}
                </p>
              </div>

              {info && (
                <div className="vt-row">
                  <label className="vt-quality">
                    <span>Quality</span>
                    <select value={quality} onChange={(e) => setQuality(e.target.value)} className="ws-select">
                      {info.qualities.map((q) => <option key={q.id} value={q.id}>{q.label}</option>)}
                    </select>
                  </label>
                  <button type="button" className="ws-btn ws-btn-solid" onClick={doDownload} disabled={downloading}>
                    <Download size={16} /> Download
                  </button>
                </div>
              )}
              <AnimatePresence initial={false}>
                {(saving || savedSize !== null) && (
                  <WorkCard
                    key="save"
                    icon={<Download size={17} />}
                    work={saving ?? { state: 'done', step: 'save', label: 'Saved', note: prettyBytes(savedSize ?? 0), pct: 100, startedAt: 0 }}
                  />
                )}
              </AnimatePresence>

              {!transcribing && (
                <div className="vt-row vt-row-tx">
                  <button type="button" className="ws-btn ws-btn-line" onClick={work?.state === 'error' ? tryAgain : doTranscribe} disabled={work?.state === 'error' ? !canTry : !file && !info}>
                    {work?.state === 'error' ? <><RotateCcw size={16} /> Try again</> : <><AlignLeft size={16} /> Transcribe</>}
                  </button>
                  {file && !work && <span className="vt-note">{config?.hosted ? 'Uploaded privately and deleted after transcribing.' : 'Audio stays on this machine.'}</span>}
                </div>
              )}
              <AnimatePresence initial={false}>
                {work && <WorkCard key="work" icon={<AlignLeft size={17} />} work={work} onCancel={cancelTranscribe} />}
              </AnimatePresence>
            </div>
          </section>

          {/* ---------- right: white transcript document ---------- */}
          <div className="vt-side">
          <section className="vt-right" aria-label="Transcript" aria-busy={transcribing}>
            <div className="vt-doc-head">
              <span><FileText size={15} /> Transcript</span>
              {transcript?.live && transcribing && transcript.total ? (
                <small><i className="vt-dot" /> {transcript.done} of {transcript.total} parts</small>
              ) : transcript && !transcribing && (
                <div className="vt-doc-actions">
                  <button type="button" onClick={copyText} title="Copy"><Copy size={15} /></button>
                  <button type="button" onClick={downloadMd} title="Download .md"><FileDown size={15} /> md</button>
                  <button type="button" onClick={downloadPdf} title="Download PDF"><FileDown size={15} /> pdf</button>
                </div>
              )}
            </div>

            <div className="vt-doc" ref={doc} onScroll={onDocScroll}>
              {transcript ? (
                <article>
                  <h3>{transcript.title}</h3>
                  <p className="vt-doc-src">Source: {transcript.source}</p>
                  {transcript.segments.map((s, idx, all) => {
                    const first = split && s.part !== undefined && s.part !== all[idx - 1]?.part;
                    return (
                      <React.Fragment key={idx}>
                        {first && <p className={`vt-part${s.fresh ? ' is-fresh' : ''}`}>Part {(s.part ?? 0) + 1}</p>}
                        <div className={`vt-seg${s.fresh ? ' is-fresh' : ''}`} style={s.fresh ? { animationDelay: `${Math.min(s.fresh, 14) * 80}ms` } : undefined}>
                          <span className="vt-time">{fmt(s.start)}</span>
                          <p>{s.text}</p>
                        </div>
                      </React.Fragment>
                    );
                  })}
                  {transcribing && <Skeleton lines={2} />}
                  {transcript.stopped && !transcribing && (
                    <div className="vt-stop">
                      <i aria-hidden="true"><X size={13} strokeWidth={3} /></i>
                      <p><b>Did not finish.</b> {transcript.stopped}{transcript.total ? ` You have ${coverage(transcript)}.` : ''}</p>
                    </div>
                  )}
                </article>
              ) : transcribing ? (
                <div className="vt-doc-wait">
                  <Skeleton lines={5} />
                  <p>The text appears here part by part.</p>
                </div>
              ) : (
                <div className="vt-doc-empty">
                  <AlignLeft size={26} strokeWidth={1.4} />
                  <p>Press <b>Transcribe</b> to turn this video into text with timestamps.</p>
                </div>
              )}
            </div>
          </section>
          <YourFiles only={OWN} />
          </div>
        </div>
      )}
    </main>
    </MotionConfig>
  );
};

export default VideoDownload;
