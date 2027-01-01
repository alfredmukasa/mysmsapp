import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { saveFinished } from '../api/saving';
import { noteDone } from '../workspace/activity';
import JSZip from 'jszip';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Combine,
  Copy,
  CopyCheck,
  Download,
  Ellipsis,
  FileSearch,
  FileUp,
  HardDrive,
  Link as LinkIcon,
  Play,
  Plus,
  RefreshCw,
  Square,
  Trash2,
} from 'lucide-react';
import {
  detectKind,
  defaultOptions,
  imageSize,
  pdfPageCount,
  actions,
  type FileKind,
  type ToolOptions,
  type ToolOutput,
  type ToolResult,
} from '../workspace/toolActions';
import {
  actionOf,
  firstService,
  isEdit,
  missing,
  optionsFor,
  serviceFor,
  servicesForFile,
  switchTo,
  type Service,
  targets,
  type Target,
} from '../workspace/services';
import { DropArt } from '../workspace/DropArt';
import { DropBox } from '../workspace/DropBox';
import { FormatGuide } from '../workspace/FormatGuide';
import { Side } from '../workspace/Side';
import { FileIcon, ServiceIcon, StatusMark, type MarkStatus } from '../workspace/fileVisuals';
import { changesIn } from '../workspace/edit';
import { MODES } from '../workspace/quality/ModeChoice';
import { ReportCard } from '../workspace/quality/ReportCard';
import { Preview } from '../workspace/Preview';
import { SheetView } from '../workspace/SheetView';
import { useDrop, useTouch } from '../workspace/useDrop';
import { usePageTitle } from '../workspace/usePageTitle';
import { saveSession, loadSession, clearSession, onSessionReset } from '../workspace/session';

const PictureEditor = lazy(() => import('../workspace/PictureEditor'));

/** Why some files were not added. Keys get their own words: people should know not to pass them around. */
const refusal = (names: string[]) => {
  if (!names.length) return '';
  const secret = names.filter((n) => /\.(pem|ppk|p12|pfx|jks|keystore)$/i.test(n));
  const other = names.filter((n) => !secret.includes(n));
  return [
    secret.length ? `${secret.join(', ')} looks like a private key, not a document, so it was not added. It never left your device. Keep it private.` : '',
    other.length ? `${other.join(', ')} can’t be converted here. Use PDF, Word, Excel, PowerPoint, email, text or image files.` : '',
  ].filter(Boolean).join(' ');
};

/* ---------- types & helpers ---------- */

type Item = {
  id: string;
  file: File;
  kind: FileKind;
  serviceId: string;
  options: ToolOptions;
  status: MarkStatus;
  /** Waiting for its turn. */
  queued?: boolean;
  progress: number;
  result?: ToolResult;
  error?: string;
  pages?: number;
  dims?: { width: number; height: number };
};

/** A file that has not been worked on, or whose settings changed since. */
const FRESH = { status: 'idle', queued: false, progress: 0, result: undefined, error: undefined } as const;
const jobOf = (i: Pick<Item, 'kind' | 'serviceId'>): Service | undefined => serviceFor(i.kind, i.serviceId);
const waitsFor = (i: Item) => missing(jobOf(i), i.options);
const extension = (name: string) => (/\.([^.]{1,8})$/.exec(name)?.[1] ?? 'file').toUpperCase();

/** How many files are worked on at once. A phone has less room for large photos. */
const AT_ONCE = window.matchMedia?.('(pointer: coarse)').matches ? 2 : 3;

type GroupRun = { key: string; running: boolean; progress: number; result?: ToolResult; error?: string };

let counter = 0;
const newId = () => `f${Date.now().toString(36)}${(counter += 1)}`;

const formatSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/* Rows and their details open and close by height, so nothing below them jumps. */
const reveal = {
  initial: { height: 0, opacity: 0 },
  animate: { height: 'auto', opacity: 1 },
  exit: { height: 0, opacity: 0 },
  transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
};
/* The result slides in once the ring has filled up. */
const revealAfterRing = { ...reveal, animate: { ...reveal.animate, transition: { ...reveal.transition, delay: 0.5 } } };

/* What a tool that keeps the file type is doing; everything else is “Converting to …”. */
const DOING: Record<string, string> = { compress: 'Compressing…', split: 'Splitting…', resize: 'Resizing…', crop: 'Cropping…', rotate: 'Rotating…', txt: 'Reading the text…' };

/* The button says what it is about to do. */
const GO: Record<string, string> = { compress: 'Compress', split: 'Split', resize: 'Resize', crop: 'Crop', rotate: 'Rotate' };

/** Documents that can be converted in three ways. */
const hasModes = (s?: Service) => Boolean(s && /^(to-word|sheet-to-word)$/.test(actionOf(s).id));
/** The finished file as something to open again and look at. */
const lookAt = (result?: ToolResult) => { const o = result?.outputs[0]; return o && result.report && /\.(docx|pdf|xlsx)$/i.test(o.name) ? new File([o.blob], o.name, { type: o.blob.type }) : undefined; };

const goFor = (s?: Service) => GO[s?.id ?? ''] ?? 'Convert';

/** For the list on the account page. */
const doneAs = ({ id, label }: { id: string; label: string }) => (({ compress: 'Compressed', split: 'Split', txt: 'Text taken out' } as Record<string, string>)[id] ?? `Converted to ${label}`);

/* Conversions the idle hero rotates through, one per minute, as a demo of what the app does.
   srcId picks the left-card icon (pdf / word / excel / mail → their icons, anything else → image). */
const SHOWCASE: { srcId: string; src: string; target: Target }[] = [
  { srcId: 'img', src: 'HEIC', target: 'jpg' },
  { srcId: 'pdf', src: 'PDF', target: 'word' },
  { srcId: 'excel', src: 'EXCEL', target: 'pdf' },
  { srcId: 'img', src: 'PNG', target: 'webp' },
  { srcId: 'word', src: 'WORD', target: 'pdf' },
  { srcId: 'mail', src: 'EMAIL', target: 'pdf' },
  { srcId: 'img', src: 'IMAGE', target: 'pdf' },
  { srcId: 'pdf', src: 'PDF', target: 'excel' },
  { srcId: 'img', src: 'IMAGE', target: 'txt' },
  { srcId: 'pdf', src: 'PDF', target: 'txt' },
];

/* ---------- page ---------- */

const HomePage = () => {
  usePageTitle('', 'Convert pictures, PDFs, Word, Excel and email files, and resize, crop or shrink your photos, right on your own device.');
  const inputRef = useRef<HTMLInputElement>(null);
  const itemsRef = useRef<Item[]>([]);
  const [items, setItems] = useState<Item[]>(() =>
    // A conversion stops when you leave the page, so a file left half-way comes back ready to convert.
    (loadSession<Item[]>('convert.items') ?? []).map((i) => ({ ...i, options: { ...defaultOptions, ...i.options }, queued: false, ...(i.status === 'running' ? { status: 'idle' as const, progress: 0 } : {}) })),
  );
  const [selectedId, setSelectedId] = useState(() => loadSession<string>('convert.selected') ?? '');
  const [target, setTarget] = useState<Target>(() => loadSession<Target>('convert.want') ?? 'jpg');
  const [targetMenu, setTargetMenu] = useState(false);
  const [sourceMenu, setSourceMenu] = useState(false);
  const [urlOpen, setUrlOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [urlBusy, setUrlBusy] = useState(false);
  const [notice, setNotice] = useState('');
  /** Someone pressed Convert while no file was ready, so every row says what it is waiting for. */
  const [nudged, setNudged] = useState(false);
  const [zipping, setZipping] = useState(false);
  /** Some files need a look, so the ZIP asks first. */
  const [zipAsk, setZipAsk] = useState(false);
  /** Read out to people who can’t see the marks. */
  const [said, setSaid] = useState('');
  const [copied, setCopied] = useState(false);
  const [spread, setSpread] = useState('');
  const [groups, setGroups] = useState<Partial<Record<FileKind, GroupRun>>>({});
  /** The two cards show examples until someone chooses what new files should become. */
  const [rotating, setRotating] = useState(() => !loadSession<Target>('convert.want'));
  const [showcaseIdx, setShowcaseIdx] = useState(0);
  const idxRef = useRef(0);
  idxRef.current = showcaseIdx;

  itemsRef.current = items;
  const selected = items.find((i) => i.id === selectedId) ?? items[0];

  /* ---- keep the workspace across navigation; clear after 30 min idle ---- */
  useEffect(() => {
    if (items.length) saveSession('convert.items', items);
    else clearSession('convert.items');
  }, [items]);
  useEffect(() => { if (!rotating) saveSession('convert.want', target); }, [rotating, target]);
  useEffect(() => {
    if (selectedId) saveSession('convert.selected', selectedId);
    else clearSession('convert.selected');
  }, [selectedId]);
  useEffect(() => onSessionReset(() => {
    itemsRef.current.forEach((i) => i.result?.outputs.forEach((o) => { try { URL.revokeObjectURL(o.url); } catch { /* */ } }));
    setItems([]);
    setSelectedId('');
    setNotice('');
  }), []);

  const patch = useCallback((id: string, change: Partial<Item>) => {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...change } : i)));
  }, []);

  /* ----- adding files ----- */

  const addFiles = useCallback(
    (list: FileList | File[], want = '') => {
      const incoming = Array.from(list);
      if (!incoming.length) return;
      // What was chosen on the front page is for the files it was chosen for. Files added later get their own.
      const ask = want || (!rotating && !itemsRef.current.length ? target : '');
      const fresh: Item[] = [];
      const skipped: string[] = [];
      for (const file of incoming) {
        const kind = detectKind(file);
        if (!kind) {
          skipped.push(file.name);
          continue;
        }
        const service = firstService(file, kind, ask);
        fresh.push({
          id: newId(),
          file,
          kind,
          serviceId: service?.id ?? '',
          options: optionsFor(service),
          status: 'idle',
          progress: 0,
        });
      }
      setNotice(refusal(skipped));
      setNudged(false);
      if (!fresh.length) return;
      setItems((prev) => [...prev, ...fresh]);
      setSelectedId((cur) => cur || fresh[0].id);
      setUrlOpen(false);
      setSourceMenu(false);
      for (const item of fresh) {
        if (item.kind === 'pdf') pdfPageCount(item.file).then((pages) => patch(item.id, { pages })).catch(() => {});
        if (item.kind === 'image') imageSize(item.file).then((dims) => dims && patch(item.id, { dims }));
      }
    },
    [target, rotating, patch],
  );

  /** What to do with the files about to be picked, when someone pressed a button that says so. */
  const wanted = useRef('');
  const openPicker = (want = '') => { wanted.current = want; inputRef.current?.click(); };

  /* whole-page drop: no permanent drop box needed */
  const touch = useTouch();
  const dragging = useDrop(useCallback((files: File[]) => addFiles(files), [addFiles]));

  /* on a phone the menu can open under the bar at the bottom: bring all of it into view */
  const sourceRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (sourceMenu) sourceRef.current?.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, [sourceMenu]);

  /* close menus on outside click */
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('[data-menu]')) {
        setTargetMenu(false);
        setSourceMenu(false);
      }
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  /* Idle hero demo: cycle the two cards through the showcase, one conversion per minute.
     Pauses while files are present or once the user has chosen a target. */
  useEffect(() => {
    if (items.length > 0 || !rotating || targetMenu) return;
    const id = window.setInterval(() => {
      const next = (idxRef.current + 1) % SHOWCASE.length;
      setShowcaseIdx(next);
      setTarget(SHOWCASE[next].target);
    }, 60000);
    return () => window.clearInterval(id);
  }, [items.length, rotating, targetMenu]);

  const importUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const link = url.trim();
    if (!link) return;
    setUrlBusy(true);
    setNotice('');
    try {
      const res = await fetch(link);
      if (!res.ok) throw new Error('bad status');
      const blob = await res.blob();
      const last = decodeURIComponent(new URL(link).pathname.split('/').pop() || '') || 'download';
      const name = last.includes('.') ? last : `${last}.${(blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`;
      addFiles([new File([blob], name, { type: blob.type })]);
      setUrl('');
    } catch {
      setNotice('Link blocked by the site. Save the file, then drop it here.');
    } finally {
      setUrlBusy(false);
    }
  };

  /* ----- running ----- */

  const revoke = (outputs?: ToolOutput[]) => outputs?.forEach((o) => URL.revokeObjectURL(o.url));
  /** The files being worked on, each with its own way to stop. */
  const stoppers = useRef(new Map<string, AbortController>());
  useEffect(() => { const all = stoppers.current; return () => all.forEach((s) => s.abort()); }, []);
  /** Stops a file, or takes it out of the line. What was made of it so far is thrown away. */
  const stop = (ids: string[]) => {
    ids.forEach((id) => stoppers.current.get(id)?.abort());
    setItems((prev) => prev.map((i) => (ids.includes(i.id) && (i.queued || i.status === 'running') ? { ...i, ...FRESH } : i)));
  };

  const runItem = useCallback(
    async (id: string, floorMs = 900) => {
      const item = itemsRef.current.find((i) => i.id === id);
      const service = item && jobOf(item);
      if (!item || !service || item.status === 'running') return;
      const action = actionOf(service);
      revoke(item.result?.outputs);
      const startedAt = Date.now();
      // Keep the transition on screen long enough to read, even for instant jobs.
      // A long list gets a smaller floor, so it doesn't crawl.
      const settle = async () => {
        const left = floorMs - (Date.now() - startedAt);
        if (left > 0) await new Promise((r) => window.setTimeout(r, left));
      };
      const stopper = new AbortController(); const { signal } = stopper; stoppers.current.set(id, stopper);
      patch(id, { ...FRESH, status: 'running', progress: 2 });
      // gentle creep so single-step tools still show motion
      const timer = window.setInterval(() => {
        if (!signal.aborted) setItems((prev) =>
          prev.map((i) =>
            i.id === id && i.status === 'running' ? { ...i, progress: Math.min(92, i.progress + (92 - i.progress) * 0.07) } : i,
          ),
        );
      }, 160);
      try {
        const result = await action.run([item.file], {
          options: item.options,
          signal,
          onProgress: (pct) => { if (!signal.aborted) setItems((prev) => prev.map((i) => (i.id === id ? { ...i, progress: Math.max(i.progress, pct) } : i))); },
        });
        if (!signal.aborted) await settle();
        if (signal.aborted || !itemsRef.current.some((i) => i.id === id)) { revoke(result.outputs); return; } // it was stopped or removed meanwhile
        const { report } = result;
        if (report?.level === 'broken') {
          // A damaged file is never handed out, saved or zipped.
          revoke(result.outputs); const error = `The finished file was damaged, so it was kept back. ${report.issues[0]?.what ?? ''}`.trim();
          patch(id, { status: 'error', progress: 0, error, result: { outputs: [], message: '', report } }); setSaid(`${item.file.name}: ${error}`);
        } else if (!result.outputs.length && result.failures?.length) {
          patch(id, { status: 'error', progress: 0, error: result.failures[0], result: undefined });
        } else {
          patch(id, { status: 'done', progress: 100, result }); setSaid(`${item.file.name}: ${report?.level === 'check' ? 'finished, but check it. ' : 'finished. '}${[...(report?.facts ?? []), ...(report?.issues ?? []).map((l) => l.what)].join('. ')}`);
          void saveFinished(result.outputs);
          void noteDone('convert', result.did ?? doneAs(service), item.file.name, result.outputs);
        }
      } catch (e) {
        if (!signal.aborted) await settle();
        if (signal.aborted) return;
        const error = e instanceof Error ? e.message : 'Something went wrong.';
        patch(id, { status: 'error', progress: 0, error }); setSaid(`${item.file.name}: ${error}`);
      } finally {
        window.clearInterval(timer);
        if (stoppers.current.get(id) === stopper) stoppers.current.delete(id);
      }
    },
    [patch],
  );

  /* Files are worked on side by side, a few at a time. Heavy work of the same kind takes turns. */
  const active = useRef(new Map<string, string | undefined>());
  const [, wake] = useState(0);
  useEffect(() => {
    const line = items.filter((i) => i.queued && !active.current.has(i.id));
    for (const item of line) {
      if (active.current.size >= AT_ONCE) break;
      const lane = actionOf(jobOf(item)!).lane;
      if (lane && [...active.current.values()].includes(lane)) continue;
      active.current.set(item.id, lane);
      void runItem(item.id, line.length > 5 ? 350 : 900).finally(() => { active.current.delete(item.id); wake((n) => n + 1); });
    }
  }); // after every change, because a finished file makes room for the next

  /** Starts these files and no others. */
  const start = (ids: string[]) => {
    setNudged(false);
    setItems((prev) => prev.map((i) => (ids.includes(i.id) && i.status !== 'running' && !waitsFor(i) ? { ...i, queued: true } : i)));
  };

  const setService = (id: string, serviceId: string) => {
    const item = itemsRef.current.find((i) => i.id === id);
    if (!item) return;
    const service = serviceFor(item.kind, serviceId);
    const from = jobOf(item);
    if (!service || item.status === 'running') return;
    // Looking at another part of the editor changes nothing about the picture, so a finished file stays.
    if (isEdit(service) && isEdit(from)) { patch(id, { serviceId: service.id, options: switchTo(service, from, item.options), ...(item.status === 'done' ? {} : FRESH) }); return; }
    revoke(item.result?.outputs);
    patch(id, { serviceId: service.id, options: switchTo(service, from, item.options), ...FRESH });
  };

  /** A new setting makes the finished file out of date, so it is taken away. */
  const setOptions = (id: string, change: Partial<ToolOptions>) => {
    const item = itemsRef.current.find((i) => i.id === id);
    if (!item || item.status === 'running') return;
    revoke(item.result?.outputs);
    patch(id, { options: { ...item.options, ...change }, ...FRESH });
  };

  /** The other files that can have the same job as this one. */
  const matesOf = (from: Item) => items.filter((i) => i.id !== from.id && i.kind === from.kind && i.status !== 'running' && servicesForFile(i.file, i.kind).some((s) => s.id === from.serviceId));
  /** Gives them the same job and settings. A part someone drew belongs to one picture, so only its shape is shared. */
  const shareWithAll = (from: Item) => {
    const mates = matesOf(from).map((i) => i.id);
    setItems((prev) => prev.map((i) => {
      if (!mates.includes(i.id)) return i;
      revoke(i.result?.outputs);
      return { ...i, serviceId: from.serviceId, options: { ...from.options, crop: null }, ...FRESH };
    }));
    setSpread(from.id);
    window.setTimeout(() => setSpread(''), 1800);
  };

  /** The order counts when files are joined into one PDF. */
  const move = (id: string, by: number) => setItems((prev) => {
    const at = prev.findIndex((i) => i.id === id);
    const mates = prev.flatMap((i, n) => (i.kind === prev[at].kind ? [n] : []));
    const to = mates[mates.indexOf(at) + by];
    if (to === undefined) return prev;
    const next = [...prev];
    [next[at], next[to]] = [next[to], next[at]];
    return next;
  });

  /** The card at the top: what new files become, or the job of the file that is selected. It never touches the others. */
  const pick = (id: string) => {
    setTargetMenu(false);
    if (selected) { if (id !== selected.serviceId) setService(selected.id, id); return; }
    setRotating(false);
    setTarget(id as Target);
  };

  const removeItem = (id: string) => {
    stoppers.current.get(id)?.abort();
    const item = itemsRef.current.find((i) => i.id === id);
    revoke(item?.result?.outputs);
    setItems((prev) => prev.filter((i) => i.id !== id));
    if (selectedId === id) setSelectedId('');
  };

  const clearAll = () => {
    stoppers.current.forEach((s) => s.abort()); setZipAsk(false);
    itemsRef.current.forEach((i) => revoke(i.result?.outputs));
    Object.values(groups).forEach((g) => revoke(g?.result?.outputs));
    setItems([]);
    setGroups({});
    setNudged(false);
    setSelectedId('');
  };

  /* merge PDFs / combine images into one PDF */
  const pdfs = items.filter((i) => i.kind === 'pdf');
  const imgs = items.filter((i) => i.kind === 'image');
  // The page size chosen for one of the pictures counts for the PDF they share.
  const paper = { ...defaultOptions, ...[selected, ...imgs].find((i) => i?.kind === 'image' && i.serviceId === 'pdf')?.options };
  // The key says what the file is made from, so a finished one goes away when the order, the paper or the files change.
  const joins = [
    ...(pdfs.length > 1 ? [{ kind: 'pdf' as const, key: pdfs.map((i) => i.id).join(), label: `Merge ${pdfs.length} PDFs`, actionId: 'merge', files: pdfs.map((i) => i.file) }] : []),
    ...(imgs.length > 1 ? [{ kind: 'image' as const, key: [paper.page, paper.edge, ...imgs.map((i) => i.id)].join(), label: `Combine ${imgs.length} images into one PDF`, actionId: 'image-to-pdf', files: imgs.map((i) => i.file) }] : []),
  ];

  const runGroup = async ({ kind, key, label, actionId, files }: (typeof joins)[number]) => {
    const set = (change: (g?: GroupRun) => GroupRun | undefined) => setGroups((all) => ({ ...all, [kind]: change(all[kind]) }));
    revoke(groups[kind]?.result?.outputs);
    set(() => ({ key, running: true, progress: 6 }));
    const timer = window.setInterval(() => set((g) => (g?.running ? { ...g, progress: Math.min(92, g.progress + (92 - g.progress) * 0.08) } : g)), 160);
    try {
      const result = await actions.find((a) => a.id === actionId)!.run(files, { options: paper });
      set(() => ({ key, running: false, progress: 100, result }));
      void saveFinished(result.outputs);
      void noteDone('convert', label, result.outputs[0]?.name ?? label, result.outputs);
    } catch (e) {
      set(() => ({ key, running: false, progress: 0, error: e instanceof Error ? e.message : 'Failed.' }));
    } finally {
      window.clearInterval(timer);
    }
  };

  /* ----- downloads ----- */

  const allOutputs = items.flatMap((i) => i.result?.outputs ?? []);
  const doubtful = items.filter((i) => i.result?.outputs.length && i.result.report?.level === 'check'); const left = items.filter((i) => i.status === 'error');
  const downloadZip = async () => {
    setZipAsk(false); setZipping(true);
    try {
      const zip = new JSZip();
      const used = new Set<string>();
      allOutputs.forEach((o) => {
        let name = o.name;
        for (let n = 2; used.has(name); n += 1) name = o.name.replace(/(\.[^.]*)?$/, `-${n}$1`);
        used.add(name);
        zip.file(name, o.blob);
      });
      const blob = await zip.generateAsync({ type: 'blob' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'converted-files.zip';
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } finally {
      setZipping(false);
    }
  };

  const copyText = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  /* ---------- UI pieces ---------- */

  const sourceMenuEl = (
    <div className="ws-split" data-menu>
      <button type="button" className="ws-btn" onClick={() => openPicker()}>
        <Plus size={18} strokeWidth={2} aria-hidden="true" /> Add files
      </button>
      <button type="button" className="ws-btn ws-btn-caret" onClick={() => setSourceMenu((v) => !v)} aria-label="File source">
        <ChevronDown size={17} />
      </button>
      <AnimatePresence>
        {sourceMenu && (
          <motion.div ref={sourceRef} className="ws-menu" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
            <button type="button" onClick={() => { setSourceMenu(false); openPicker(); }}>
              <HardDrive size={15} /> My computer
            </button>
            <button type="button" onClick={() => { setSourceMenu(false); setUrlOpen(true); }}>
              <LinkIcon size={15} /> By URL
            </button>
            <span className="ws-menu-off">Drive · Dropbox · OneDrive soon</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );

  const urlForm = urlOpen && (
    <form className="ws-url" onSubmit={importUrl}>
      <input type="url" placeholder="https://…/file.png" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="File URL" autoFocus />
      <button type="submit" className="ws-btn" disabled={urlBusy}>{urlBusy ? 'Fetching…' : 'Add'}</button>
    </form>
  );

  const hasItems = items.length > 0;
  const showcase = !hasItems && rotating ? SHOWCASE[showcaseIdx] : null;
  const doneCount = items.filter((i) => i.status === 'done').length;
  const selJob = selected && jobOf(selected);
  const selAction = selJob ? actionOf(selJob) : null;
  // A document that becomes a PDF has nothing to adjust, so it gets no Settings panel.
  const Controls = selAction?.id === 'server-convert' && selected?.options.format === 'application/pdf' ? undefined : selAction?.Controls;
  const editing = selAction?.id === 'edit';
  // Files often come in a pile. One button gives the others of the same kind the same job.
  const mates = selected && selJob && servicesForFile(selected.file, selected.kind).length > 1 && (!editing || changesIn({ ...selected.options, crop: null }).length > 0) ? matesOf(selected) : [];
  const shareEl = selected && mates.length > 0 && (
    <button type="button" className="ws-ghost pe-all" disabled={selected.status === 'running'} onClick={() => shareWithAll(selected)}>
      {spread === selected.id ? <><Check size={14} aria-hidden="true" /> Done for all {mates.length + 1}</> : <><CopyCheck size={14} aria-hidden="true" /> Use for all {mates.length + 1} {{ image: 'pictures', pdf: 'PDFs', docx: 'files', sheet: 'files', mail: 'emails', server: 'files' }[selected.kind]}</>}
    </button>
  );

  // Convert starts the files that have a job, are set up, and are not finished. The rest stay as they are.
  const waiting = items.filter((i) => i.status === 'idle' && !i.queued);
  const ready = waiting.filter((i) => !waitsFor(i));
  const failed = items.filter((i) => i.status === 'error' && !i.queued);
  const busy = items.some((i) => i.queued || i.status === 'running');
  const sameJob = (list: Item[]) => list.length > 0 && list.every((i) => goFor(jobOf(i)) === goFor(jobOf(list[0])));
  const go = ready.length
    ? sameJob(ready) ? `${goFor(jobOf(ready[0]))}${items.length > 1 ? ` ${ready.length} file${ready.length === 1 ? '' : 's'}` : ''}` : `Start ${ready.length} jobs`
    : busy ? 'Working…' : !waiting.length && failed.length ? 'Try again' : sameJob(waiting) ? goFor(jobOf(waiting[0])) : 'Convert';
  const press = () => {
    if (ready.length) start(ready.map((i) => i.id));
    else if (waiting.length) { setNudged(true); setSelectedId((waiting.find((i) => i.id === selected?.id) ?? waiting[0]).id); }
    else start(failed.map((i) => i.id));
  };

  return (
    <main className="ws">
      <p className="qy-said" role="status">{said}</p>
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) addFiles(e.target.files, wanted.current);
          wanted.current = '';
          e.target.value = '';
        }}
      />

      <AnimatePresence>
        {dragging && (
          <motion.div className="ws-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <DropArt name="convert" />
            <strong>Drop to add</strong>
          </motion.div>
        )}
      </AnimatePresence>

      <header className="ws-hero is-compact">
        <div className="ws-hero-copy">
          <h1>Convert Any File</h1>
          {!hasItems && <p>Drop a file and pick what to turn it into — images and documents, right in your browser.</p>}
        </div>

        <div className="ws-viz">
          <button type="button" className="ws-card" onClick={() => openPicker()} title={hasItems ? 'Add files' : 'Choose files'}>
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={showcase ? `src-${showcase.src}` : selected ? extension(selected.file.name) : 'any'}
                className="ws-card-face"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.45 }}
              >
                {showcase ? <ServiceIcon serviceId={showcase.srcId} size={26} /> : selected ? <FileIcon name={selected.file.name} size={26} /> : <FileUp size={26} strokeWidth={1.5} />}
                <strong>{showcase ? showcase.src : selected ? extension(selected.file.name) : 'ANY'}</strong>
              </motion.span>
            </AnimatePresence>
            <ChevronDown size={14} className="ws-card-caret" />
          </button>

          <div className="ws-conv" aria-hidden="true">
            <span className="ws-conv-ring"><RefreshCw size={20} className="ws-conv-spin" /></span>
            <small>TO</small>
          </div>

          <div className="ws-card-wrap" data-menu>
            <button type="button" className="ws-card ws-card-out" onClick={() => setTargetMenu((v) => !v)} disabled={selected?.status === 'running'} aria-haspopup="menu" aria-expanded={targetMenu} aria-label={selected ? `What to do with ${selected.file.name}: ${selJob?.label ?? 'not chosen yet'}` : undefined}>
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={`tgt-${selected ? selJob?.id ?? 'none' : target}`}
                  className="ws-card-face"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.45 }}
                >
                  {selected && !selJob ? <Ellipsis size={26} strokeWidth={1.8} /> : <ServiceIcon serviceId={selJob?.id ?? target} kind={selJob && selected?.kind} size={26} />}
                  <strong>{(selected ? selJob?.label.replace(/ \(.*/, '') ?? 'Choose' : targets.find((t) => t.id === target)!.label).toUpperCase()}</strong>
                </motion.span>
              </AnimatePresence>
              <ChevronDown size={14} className="ws-card-caret" />
            </button>
            <AnimatePresence>
              {targetMenu && (
                <motion.div className="ws-menu ws-menu-right" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
                  {(selected ? servicesForFile(selected.file, selected.kind) : targets).map((t) => {
                    const on = t.id === (selected ? selected.serviceId : target);
                    return <button key={t.id} type="button" className={on ? 'is-on' : ''} onClick={() => pick(t.id)}>{t.label}{on && <Check size={14} />}</button>;
                  })}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </header>

      {notice && <p className="ws-notice" role="alert">{notice}</p>}

      {!hasItems && (
        <>
          <div className="ws-grid is-start">
            <DropBox art="convert" label="Add files" title={touch ? 'Choose your files' : 'Drop files here'} hint={touch ? 'Any kind, from this device' : 'or choose from your device'} action={sourceMenuEl} below={urlForm} />
            <Side title="Preview" empty Icon={FileSearch} />
          </div>
          <FormatGuide onPick={(to) => { setRotating(false); if (targets.some((t) => t.id === to)) { setTarget(to as Target); openPicker(); } else openPicker(to); }} />
        </>
      )}

      {hasItems && (
        <div className={`ws-grid${editing ? ' is-editing' : ''}${items.length > 5 ? ' is-long' : ''}`}>
          {/* ---- files ---- */}
          <MotionConfig reducedMotion="user">
          <section className="ws-list" aria-label="Files">
            <DropBox art="convert" small title={touch ? 'More files' : 'Drop files here'} action={sourceMenuEl} below={urlForm} />
            <div className="ws-list-head">
              <strong>Files <span>{items.length}</span></strong>
            </div>

            <ul>
              <AnimatePresence initial={false}>
                {items.map((item) => {
                  const options = servicesForFile(item.file, item.kind);
                  const service = jobOf(item);
                  const waits = item.status === 'idle' && !item.queued ? waitsFor(item) : '';
                  const isSel = item.id === selected?.id;
                  const running = item.status === 'running';
                  const outputs = item.result?.outputs ?? [];
                  const report = item.result?.report;
                  const problems = [...(item.status === 'error' && item.error ? [item.error] : []), ...((item.status === 'done' && item.result?.failures) || [])]
                    .map((f) => f.replace(`${item.file.name}: `, '')); // the row already shows the name
                  // Before → after size for the Compress tool.
                  const outBytes = outputs.reduce((n, o) => n + o.blob.size, 0);
                  const saved =
                    item.serviceId === 'compress' && item.status === 'done' && outBytes
                      ? Math.round((1 - outBytes / item.file.size) * 100)
                      : null;
                  const detail = running
                    ? (DOING[item.serviceId] ?? `Converting to ${service?.label}…`)
                    : item.queued
                      ? 'Waiting…'
                      : waits && service && items.length > 1
                        ? 'Not set up yet'
                      : hasModes(service) && item.options.mode !== 'smart'
                        ? MODES[item.options.mode].name
                      : item.pages
                        ? `${item.pages} page${item.pages === 1 ? '' : 's'}`
                        : item.dims
                          ? `${item.dims.width}×${item.dims.height}`
                          : '';
                  return (
                    <motion.li key={item.id} {...reveal}>
                      <div className={`ws-file${isSel ? ' is-selected' : ''} is-${item.status}`} onClick={() => setSelectedId(item.id)} onFocus={(e) => { if (e.target.matches(':focus-visible')) setSelectedId(item.id); /* by keyboard only: a press must not move the page before its click is done */ }}>
                        <span className="ws-file-icon">
                          <FileIcon name={item.file.name} size={26} />
                          <AnimatePresence>
                            {running && (
                              <motion.span
                                className="ws-file-badge"
                                initial={{ opacity: 0, scale: 0.3 }}
                                animate={{ opacity: 1, scale: 1 }}
                                exit={{ opacity: 0, scale: 0.3 }}
                                transition={{ type: 'spring', stiffness: 420, damping: 26 }}
                              >
                                <ServiceIcon serviceId={item.serviceId} kind={item.kind} size={13} />
                              </motion.span>
                            )}
                          </AnimatePresence>
                        </span>

                        <div className="ws-file-info">
                          <span className="ws-file-name" title={item.file.name}>{item.file.name}</span>
                          <span className="ws-file-meta">
                            {formatSize(item.file.size)}
                            {detail && <span key={detail} className="ws-file-detail"> · {detail}</span>}
                          </span>
                        </div>

                        <div className="ws-file-tools" onClick={(e) => e.stopPropagation()}>
                          <span className={`ws-pick${running ? ' is-busy' : ''}${service ? '' : ' is-open'}`}>
                            {service ? <ServiceIcon serviceId={item.serviceId} kind={item.kind} size={14} /> : <Ellipsis size={14} aria-hidden="true" />}
                            <select value={item.serviceId} onChange={(e) => setService(item.id, e.target.value)} disabled={running} aria-label={`Convert ${item.file.name} to`}>
                              {!service && <option value="" disabled hidden>Choose…</option>}
                              {options.map((s) => (
                                <option key={s.id} value={s.id}>{s.label}</option>
                              ))}
                            </select>
                            <ChevronDown size={13} aria-hidden="true" />
                          </span>
                          {isSel && joins.some((j) => j.kind === item.kind) && ([['up', -1, ArrowUp], ['down', 1, ArrowDown]] as const).map(([way, by, Icon]) => {
                            const mates = item.kind === 'pdf' ? pdfs : imgs;
                            return (
                              <button key={way} type="button" className="ws-x" disabled={!mates[mates.indexOf(item) + by]} onClick={() => move(item.id, by)} aria-label={`Move ${item.file.name} ${way}`} title={`Move ${way}`}>
                                <Icon size={14} />
                              </button>
                            );
                          })}
                          {(running || item.queued) && (
                            <button type="button" className="ws-x is-stop" onClick={() => stop([item.id])} aria-label={`Stop ${item.file.name}`} title="Stop">
                              <Square size={12} fill="currentColor" aria-hidden="true" />
                            </button>
                          )}
                          <button type="button" className="ws-x" onClick={() => removeItem(item.id)} aria-label={`Remove ${item.file.name}`} title="Remove">
                            <Trash2 size={14} />
                          </button>
                        </div>

                        <span className="ws-mark-box">
                          <StatusMark status={item.status} progress={item.progress} warn={report?.level === 'check'} />
                          {items.length > 1 && item.status === 'idle' && !item.queued && !waits && (
                            <button type="button" className="ws-start" onClick={(e) => { e.stopPropagation(); start([item.id]); }} aria-label={`${goFor(service)} only ${item.file.name}`} title={`${goFor(service)} only this file`}>
                              <Play size={12} fill="currentColor" aria-hidden="true" />
                            </button>
                          )}
                        </span>

                        <AnimatePresence initial={false}>
                          {(outputs.length > 0 || problems.length > 0 || report || (nudged && waits)) && !running && (
                            <motion.div key="more" className="ws-file-more" {...revealAfterRing} onClick={(e) => e.stopPropagation()}>
                              {nudged && waits && <p className="ws-ask" role="alert">{waits}</p>}
                              {problems.map((f) => <p key={f} className="ws-err">{f}</p>)}
                              {item.status === 'error' && items.length > 1 && !item.queued && <button type="button" className="ws-ghost ws-again" onClick={() => start([item.id])}><RefreshCw size={13} aria-hidden="true" /> Try again</button>}
                              {report && !item.queued && <ReportCard key={outputs[0]?.url ?? 'kept-back'} report={report} file={item.file} output={lookAt(item.result)} onOriginal={hasModes(service) ? () => { setOptions(item.id, { mode: 'original' }); start([item.id]); } : undefined} />}
                              {outputs.slice(0, 4).map((o, n) => (
                                <a key={o.url} className="ws-result" href={o.url} download={o.name} title={`Download ${o.name}`}>
                                  <FileIcon name={o.name} size={16} />
                                  <span>{o.name}</span>
                                  <small>{formatSize(o.blob.size)}</small>
                                  {n === 0 && report?.level === 'check' && <small className="is-anyway">Download anyway</small>}
                                  {saved !== null && (
                                    <small className={saved > 0 ? 'is-down' : 'is-up'}>
                                      {saved > 0 ? `${saved}% smaller` : saved === 0 ? 'same size' : `${-saved}% larger`}
                                    </small>
                                  )}
                                  <Download size={14} aria-hidden="true" />
                                </a>
                              ))}
                              {outputs.length > 4 && <span className="ws-more">+{outputs.length - 4} more in ZIP</span>}
                              {item.result?.notes?.map((n) => <p key={n} className="tl-note">{n}</p>)}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>

            {joins.map((join) => {
              const now = groups[join.kind]?.key === join.key ? groups[join.kind] : undefined;
              return (
                <div key={join.kind} className="ws-group">
                  <button type="button" className="ws-group-run" onClick={() => runGroup(join)} disabled={groups[join.kind]?.running}>
                    <Combine size={16} aria-hidden="true" />
                    <span>{join.label}</span>
                    <StatusMark status={!now ? 'idle' : now.running ? 'running' : now.error ? 'error' : 'done'} progress={now?.progress ?? 0} />
                  </button>
                  <AnimatePresence initial={false}>
                    {now && !now.running && (now.error || now.result) && (
                      <motion.div key="more" {...revealAfterRing} className="ws-file-more">
                        {now.error && <p className="ws-err">{now.error}</p>}
                        {now.result?.outputs.map((o) => (
                          <a key={o.url} className="ws-result" href={o.url} download={o.name} title={`Download ${o.name}`}>
                            <FileIcon name={o.name} size={16} />
                            <span>{o.name}</span>
                            <small>{formatSize(o.blob.size)}</small>
                            <Download size={14} aria-hidden="true" />
                          </a>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}

            {zipAsk && allOutputs.length > 1 && (doubtful.length > 0 || left.length > 0) && (
              <div className="qy-zip" role="alert">
                {doubtful.length > 0 && <p><b>Check {doubtful.length === 1 ? 'this file' : 'these files'} first:</b> {doubtful.map((i) => i.file.name).join(', ')}</p>}
                {left.length > 0 && <p><b>Not in the ZIP:</b> {left.map((i) => i.file.name).join(', ')}</p>}
                <button type="button" className="ws-ghost" onClick={downloadZip}><Archive size={14} aria-hidden="true" /> Download anyway</button>
              </div>
            )}
            <div className="ws-actions">
              <button type="button" className="ws-ghost" onClick={clearAll}><Trash2 size={14} /> Clear</button>
              {allOutputs.length > 1 && (
                <button type="button" className="ws-ghost" onClick={() => { if (doubtful.length || left.length) setZipAsk((v) => !v); else void downloadZip(); }} disabled={zipping} aria-expanded={doubtful.length || left.length ? zipAsk : undefined}>
                  <Archive size={14} /> {zipping ? 'Zipping…' : `ZIP (${allOutputs.length})`}
                </button>
              )}
              {doneCount > 0 && <span className="ws-count">{doneCount}/{items.length} done</span>}
              {busy && items.length > 1 && <button type="button" className="ws-ghost" onClick={() => stop(items.map((i) => i.id))}><Square size={11} fill="currentColor" aria-hidden="true" /> Stop all</button>}
              <button type="button" className="ws-go" onClick={press} disabled={!ready.length && !(busy ? 0 : waiting.length + failed.length)}>{go}</button>
            </div>
          </section>
          </MotionConfig>

          {/* ---- preview & settings ---- */}
          <aside className="ws-side">
            {selected && (
              <>
                {editing ? (
                  <Suspense fallback={<div className="ws-panel pe pe-wait" role="status"><span className="route-spin" aria-hidden="true" />Opening…</div>}>
                    <PictureEditor key={selected.id} file={selected.file} options={selected.options} busy={selected.status === 'running'} set={(change) => setOptions(selected.id, change)} onTab={(tab) => setService(selected.id, tab)}>{shareEl}</PictureEditor>
                  </Suspense>
                ) : <Preview key={selected.id} file={selected.file} about={`${selected.file.name.split('.').pop()?.toUpperCase()} · ${formatSize(selected.file.size)}`} />}

                {Controls && (
                  <div className="ws-panel">
                    <div className="ws-panel-head"><span>Settings</span><em>{selJob?.label}</em></div>
                    <fieldset className="ws-settings" disabled={selected.status === 'running'}>
                      <Controls options={selected.options} set={(change) => setOptions(selected.id, change)} />
                    </fieldset>
                    {shareEl && <div className="pe-foot">{shareEl}</div>}
                  </div>
                )}

                {!editing && !Controls && shareEl && <div className="ws-panel"><div className="pe-foot">{shareEl}</div></div>}

                {selected.result?.tables && (
                  <div className="ws-panel">
                    <div className="ws-panel-head"><span>Tables</span><em>Check them</em></div>
                    <SheetView key={selected.result.outputs[0]?.url} sheets={selected.result.tables} most={[200, 40]} />
                  </div>
                )}

                {selected.result?.text && (
                  <div className="ws-panel is-text">
                    <div className="ws-panel-head">
                      <span>Text</span>
                      <button type="button" className="ws-ghost" onClick={() => copyText(selected.result!.text!)}>
                        {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <textarea className="ws-text" aria-label="Text from the file" readOnly value={selected.result.text} />
                  </div>
                )}
              </>
            )}
          </aside>
        </div>
      )}
    </main>
  );
};

export default HomePage;
