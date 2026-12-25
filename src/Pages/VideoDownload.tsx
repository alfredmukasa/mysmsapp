import React, { DragEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlignLeft, Clapperboard, Copy, Download, FileDown, FileText, Globe,
  Link2, Play, Plus, UploadCloud,
} from 'lucide-react';
import type { IconType } from 'react-icons';
import {
  SiYoutube, SiInstagram, SiFacebook, SiTiktok, SiX, SiVimeo, SiTwitch,
  SiDailymotion, SiReddit, SiSoundcloud,
} from 'react-icons/si';
import { jsPDF } from 'jspdf';
import { API_BASE_URL } from '../apiConfig';
import { cancelJob, getConfig, postWhenFree, transcribe, uploadFile, useConfig, type Progress } from '../api/client';
import { saveSession, loadSession, clearSession, saveLocal, loadLocal, clearLocal, onSessionReset } from '../workspace/session';

// Sites with a recognisable brand icon; anything else falls back to a globe.
type Brand = { match: RegExp; Icon: IconType; color: string; label: string };
const BRANDS: Brand[] = [
  { match: /youtu/i, Icon: SiYoutube, color: '#FF0000', label: 'YouTube' },
  { match: /tiktok/i, Icon: SiTiktok, color: '#f4f4f5', label: 'TikTok' },
  { match: /instagram/i, Icon: SiInstagram, color: '#E4405F', label: 'Instagram' },
  { match: /facebook|fb\b/i, Icon: SiFacebook, color: '#1877F2', label: 'Facebook' },
  { match: /twitter|(^|[^a-z])x([^a-z]|$)/i, Icon: SiX, color: '#f4f4f5', label: 'X' },
  { match: /vimeo/i, Icon: SiVimeo, color: '#1AB7EA', label: 'Vimeo' },
  { match: /twitch/i, Icon: SiTwitch, color: '#9146FF', label: 'Twitch' },
  { match: /dailymotion/i, Icon: SiDailymotion, color: '#0A84FF', label: 'Dailymotion' },
  { match: /reddit/i, Icon: SiReddit, color: '#FF4500', label: 'Reddit' },
  { match: /soundcloud/i, Icon: SiSoundcloud, color: '#FF5500', label: 'SoundCloud' },
];
// Icons shown on the start screen as a hint of what works.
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
type Segment = { start: number; end: number; text: string };
type Transcript = { title: string; source: string; segments: Segment[]; text: string };

const fmt = (sec: number) => {
  if (!sec || sec < 0) sec = 0;
  const s = Math.floor(sec % 60);
  const m = Math.floor((sec / 60) % 60);
  const h = Math.floor(sec / 3600);
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
};

const prettyBytes = (n: number) => {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
};

const VideoDownload = () => {
  const [url, setUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [info, setInfo] = useState<Info | null>(null);
  const [quality, setQuality] = useState('best');
  const [probing, setProbing] = useState(false);
  const [notice, setNotice] = useState('');
  const [dragging, setDragging] = useState(false);
  const [showPicker, setShowPicker] = useState(true);

  const [downloading, setDownloading] = useState(false);
  const [savedSize, setSavedSize] = useState<number | null>(null);

  const [tx, setTx] = useState<{ phase: string; pct: number; label: string } | null>(null);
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
      if (snap.transcript) setTranscript(snap.transcript);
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
    setTranscript(null); setSavedSize(null); setTx(null); setResumed(null); setShowPicker(true);
    lastProbed.current = '';
  }), []);

  const hasSource = Boolean(info || file || resumed);

  const resetAll = () => {
    cancelTranscribe(); setResumed(null);
    setUrl(''); setFile(null); setInfo(null); setQuality('best');
    setNotice(''); setSavedSize(null); setTx(null); setTranscript(null);
    setShowPicker(true);
  };

  /* ---------- load a URL ---------- */
  const probe = async (event?: FormEvent) => {
    event?.preventDefault();
    const link = url.trim();
    if (!/^https?:\/\//i.test(link)) { setNotice('Paste a full video link (https://…).'); return; }
    lastProbed.current = link;
    setProbing(true); setNotice(''); setInfo(null); setFile(null); setSavedSize(null); setTranscript(null);
    try {
      const res = await postWhenFree('/media/info', {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: link }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Could not read that link.');
      setInfo(data);
      setQuality(data.qualities?.[0]?.id ?? 'best');
      setShowPicker(false);
    } catch (e) {
      setNotice(netMsg(e, 'Could not read that link.'));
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

  /* ---------- pick / drop a local file ---------- */
  const takeFile = (f: File) => {
    const max = config?.uploads.maxTranscribeBytes ?? FALLBACK_MAX_BYTES;
    if (f.size > max) {
      setNotice(`That file is ${prettyBytes(f.size)}. Please choose one under ${Math.round(max / MB)} MB, or paste a link instead.`);
      return;
    }
    cancelTranscribe(); setResumed(null);
    setFile(f); setInfo(null); setUrl(''); setNotice(''); setSavedSize(null); setTranscript(null);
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
    setDownloading(true); setNotice(''); setSavedSize(null);
    try {
      const res = await postWhenFree('/media/download', {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim(), quality, title: info.title }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.message || 'Download failed.');
      }
      const blob = await res.blob();
      const ext = quality === 'audio' ? 'mp3' : 'mp4';
      const name = `${info.title.replace(/[^\w\s.-]/g, '').trim() || 'video'}.${ext}`;
      saveBlob(blob, name);
      setSavedSize(blob.size);
    } catch (e) {
      setNotice(netMsg(e, 'Download failed.'));
    } finally {
      setDownloading(false);
    }
  };

  /* ---------- transcribe (SSE over fetch) ---------- */
  const labelFor = (p: { phase: string; pct?: number }) => {
    switch (p.phase) {
      case 'queued': return 'Waiting for a free slot…';
      case 'upload': return `Uploading… ${p.pct ?? 0}%`;
      case 'fetch': return 'Fetching audio…';
      case 'extract': return 'Extracting audio…';
      case 'model': return `Loading speech model… ${p.pct ?? 0}%`;
      case 'transcribe': return `Transcribing… ${p.pct ?? 0}%`;
      default: return 'Working…';
    }
  };

  type Result = { text: string; segments: Segment[] };
  const run = useRef<{ abort: AbortController; jobId: string; leaving: boolean } | null>(null);

  // A job belongs to the server once it starts: leaving or refreshing the page only stops
  // watching it, and this picks it up again. Only Cancel (or changing the video) ends it.
  const follow = async (begin: (r: NonNullable<typeof run.current>) => Promise<Result>, title: string, source: string) => {
    const mine = { abort: new AbortController(), jobId: '', leaving: false };
    run.current = mine;
    setTx({ phase: 'fetch', pct: 0, label: 'Starting…' });
    setTranscript(null); setNotice('');
    const settled = () => { if (mine.jobId) clearLocal('video.job'); };
    try {
      const result = await begin(mine);
      settled();
      if (!result.segments?.length) throw new Error('No speech was found in this video.');
      if (run.current === mine) setTranscript({ title, source, segments: result.segments, text: result.text });
    } catch (e) {
      if (mine.abort.signal.aborted) return;
      settled();
      setNotice(netMsg(e, 'Transcription failed.'));
    } finally {
      if (run.current === mine) { run.current = null; if (!mine.leaving) setTx(null); }
    }
  };
  const onProgress = (p: Progress) => {
    const pct = p.phase === 'transcribe' || p.phase === 'model' || p.phase === 'upload' ? (p.pct ?? 0) : 0;
    setTx({ phase: p.phase, pct, label: labelFor(p) });
  };

  const doTranscribe = () => {
    if (!hasSource || tx || (!file && !info)) return;
    const title = info?.title || file?.name || 'Transcript';
    const source = info?.source || 'Local file';
    void follow(async (mine) => {
      const { signal } = mine.abort;
      const sessions = (await getConfig())?.uploads.sessions;
      let init: RequestInit;
      if (file && !sessions) {
        const fd = new FormData();
        fd.append('file', file);
        init = { body: fd };
      } else {
        const input = file
          ? { uploadId: await uploadFile(file, 'transcribe', { signal, keepOnAbort: () => mine.leaving, onProgress: (pct) => onProgress({ phase: 'upload', pct }) }) }
          : { url: url.trim() };
        init = { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) };
      }
      const onJob = (id: string) => { mine.jobId = id; saveLocal('video.job', { id, title, source }); };
      return transcribe<Result>({ init }, { onJob, onProgress }, signal);
    }, title, source);
  };

  const cancelTranscribe = () => {
    const current = run.current;
    run.current = null;
    setTx(null);
    if (!current) return;
    clearLocal('video.job');
    current.abort.abort();
    if (current.jobId) cancelJob(current.jobId).catch(() => setNotice('Couldn’t reach the server to cancel. The transcription may still be running.'));
  };

  // Pick up a job that was running when the page was left or refreshed.
  useEffect(() => {
    const job = loadLocal<{ id: string; title: string; source: string }>('video.job');
    if (job && !run.current) {
      setResumed({ title: job.title, source: job.source }); setShowPicker(false);
      void follow((mine) => { mine.jobId = job.id; return transcribe<Result>({ jobId: job.id }, { onProgress }, mine.abort.signal); }, job.title, job.source);
    }
    return () => { const r = run.current; if (r && r.jobId) { r.leaving = true; r.abort.abort(); run.current = null; } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- exports ---------- */
  const buildMd = (t: Transcript) => {
    const head = `# ${t.title}\n\n_Source: ${t.source}_\n\n`;
    const body = t.segments.map((s) => `**[${fmt(s.start)}]** ${s.text}`).join('\n\n');
    return head + body + '\n';
  };

  const copyText = async () => {
    if (!transcript) return;
    await navigator.clipboard.writeText(transcript.segments.map((s) => `[${fmt(s.start)}] ${s.text}`).join('\n'));
    setNotice('Transcript copied.');
    window.setTimeout(() => setNotice(''), 1800);
  };

  const downloadMd = () => {
    if (!transcript) return;
    const name = `${(transcript.title || 'transcript').replace(/[^\w\s.-]/g, '').trim() || 'transcript'}.md`;
    saveBlob(new Blob([buildMd(transcript)], { type: 'text/markdown;charset=utf-8' }), name);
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
    <main
      className="ws"
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <AnimatePresence>
        {dragging && (
          <motion.div className="ws-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <UploadCloud size={44} strokeWidth={1.4} />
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
      {notice && <p className="ws-notice" role="status">{notice}</p>}

      {!hasSource && showPicker && (
        <motion.section className="ws-drop" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}>
          <Clapperboard size={34} strokeWidth={1.4} className="ws-drop-icon" />
          <h2>Add a video to start</h2>
          <p>Paste a link, or drop a file anywhere on this page</p>
          <button type="button" className="ws-btn ws-btn-solid" onClick={() => fileInput.current?.click()}>
            <Plus size={16} /> Select file
          </button>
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
            <button type="submit" className="ws-btn ws-btn-line" disabled={probing}>
              {probing ? 'Reading…' : 'Load'}
            </button>
          </form>

          <div className="vt-works" aria-label="Supported sites">
            <span className="vt-works-cap">Works with</span>
            {POPULAR.map(({ Icon, color, label }) => (
              <span className="vt-chip" key={label} title={label}><Icon size={16} color={color} /></span>
            ))}
            <span className="vt-chip vt-chip-more" title="and many more sites"><Globe size={15} /> +more</span>
          </div>

          <p className="vt-hint">Only download videos you have the right to use.</p>
        </motion.section>
      )}

      {hasSource && (
        <div className="vt-grid">
          {/* ---------- left: preview + actions ---------- */}
          <section className="vt-left" aria-label="Video">
            <div className="vt-left-head">
              <strong className="vt-src">
                {file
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
                  <Download size={16} /> {downloading ? 'Preparing…' : 'Download'}
                </button>
              </div>
            )}
            {savedSize != null && <p className="vt-saved">Saved · {prettyBytes(savedSize)}</p>}

            <div className="vt-row vt-row-tx">
              <button type="button" className="ws-btn ws-btn-line" onClick={doTranscribe} disabled={Boolean(tx) || (!file && !info)}>
                <AlignLeft size={16} /> {tx ? 'Transcribing…' : 'Transcribe'}
              </button>
              {tx && <button type="button" className="ws-ghost" onClick={cancelTranscribe}>Cancel</button>}
              {file && !tx && <span className="vt-note">{config?.hosted ? 'Uploaded privately and deleted after transcribing.' : 'Audio stays on this machine.'}</span>}
            </div>

            {tx && (
              <div className="vt-prog" role="status">
                <div className={`ws-bar${tx.phase === 'fetch' || tx.phase === 'extract' || tx.phase === 'queued' ? ' vt-indet' : ''}`}>
                  <i style={{ width: `${tx.pct}%` }} />
                </div>
                <span>{tx.label}</span>
              </div>
            )}
          </section>

          {/* ---------- right: white transcript document ---------- */}
          <section className="vt-right" aria-label="Transcript">
            <div className="vt-doc-head">
              <span><FileText size={15} /> Transcript</span>
              {transcript && (
                <div className="vt-doc-actions">
                  <button type="button" onClick={copyText} title="Copy"><Copy size={15} /></button>
                  <button type="button" onClick={downloadMd} title="Download .md"><FileDown size={15} /> md</button>
                  <button type="button" onClick={downloadPdf} title="Download PDF"><FileDown size={15} /> pdf</button>
                </div>
              )}
            </div>

            <div className="vt-doc">
              {transcript ? (
                <article>
                  <h3>{transcript.title}</h3>
                  <p className="vt-doc-src">Source: {transcript.source}</p>
                  {transcript.segments.map((s, idx) => (
                    <div className="vt-seg" key={idx}>
                      <span className="vt-time">{fmt(s.start)}</span>
                      <p>{s.text}</p>
                    </div>
                  ))}
                </article>
              ) : tx ? (
                <div className="vt-doc-empty"><span className="vt-spin" /> {tx.label}</div>
              ) : (
                <div className="vt-doc-empty">
                  <AlignLeft size={26} strokeWidth={1.4} />
                  <p>Press <b>Transcribe</b> to turn this video into text with timestamps.</p>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </main>
  );
};

export default VideoDownload;
