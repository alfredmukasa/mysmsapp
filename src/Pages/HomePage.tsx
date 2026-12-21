import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import JSZip from 'jszip';
import {
  FaFileAlt,
  FaFileExcel,
  FaFileImage,
  FaFilePdf,
  FaFilePowerpoint,
  FaFileWord,
} from 'react-icons/fa';
import {
  Archive,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileUp,
  HardDrive,
  Link as LinkIcon,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  detectKind,
  imageSize,
  pdfPageCount,
  pdfThumbs,
  docxPreview,
  actions,
  type FileKind,
  type ToolOptions,
  type ToolOutput,
  type ToolResult,
} from '../workspace/toolActions';
import {
  actionOf,
  defaultService,
  optionsFor,
  serviceFor,
  servicesForFile,
  targets,
  type Target,
} from '../workspace/services';
import { saveSession, loadSession, clearSession, onSessionReset } from '../workspace/session';

/* ---------- types & helpers ---------- */

type Status = 'idle' | 'running' | 'done' | 'error';
type Item = {
  id: string;
  file: File;
  kind: FileKind;
  serviceId: string;
  options: ToolOptions;
  status: Status;
  progress: number;
  result?: ToolResult;
  error?: string;
  pages?: number;
  dims?: { width: number; height: number };
};

type Preview =
  | { kind: 'image'; src: string }
  | { kind: 'pdf'; thumbs: string[]; pages: number }
  | { kind: 'docx'; text: string }
  | { kind: 'none' };

let counter = 0;
const newId = () => `f${Date.now().toString(36)}${(counter += 1)}`;

const formatSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const FileIcon = ({ file, size = 22 }: { file: File; size?: number }) => {
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf')) return <FaFilePdf size={size} color="#f25c54" />;
  if (/\.(docx?|docm|dotx?|odt|rtf|pages)$/.test(name)) return <FaFileWord size={size} color="#4a8bf5" />;
  if (/\.(xlsx?|xlsm|ods|csv|numbers)$/.test(name)) return <FaFileExcel size={size} color="#3ebd7a" />;
  if (/\.(pptx?|pptm|pps|ppsx|odp|key)$/.test(name)) return <FaFilePowerpoint size={size} color="#f0883e" />;
  if (file.type.startsWith('image/') || detectKind(file) === 'image' || detectKind(file) === 'server')
    return <FaFileImage size={size} color="#b48cf2" />;
  return <FaFileAlt size={size} color="#a1a1aa" />;
};

/* Icon for a conversion target, chosen by the service id. */
const ServiceIcon = ({ serviceId, size = 30 }: { serviceId: string; size?: number }) => {
  if (serviceId === 'word') return <FaFileWord size={size} color="#4a8bf5" />;
  if (serviceId === 'pdf') return <FaFilePdf size={size} color="#f25c54" />;
  if (serviceId === 'txt') return <FaFileAlt size={size} color="#a1a1aa" />;
  return <FaFileImage size={size} color="#b48cf2" />; // jpg / png / webp / compress / resize / rotate
};

/* The “source → (spinning) → target” transition shown while a file converts. */
const ConvertFlow = ({ file, serviceId, label, size = 30 }: { file: File; serviceId: string; label: string; size?: number }) => (
  <div className="ws-flow" aria-label={`Converting to ${label}`}>
    <motion.span className="ws-flow-ico" animate={{ y: [0, -4, 0] }} transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}>
      <FileIcon file={file} size={size} />
    </motion.span>
    <span className="ws-flow-arrow"><RefreshCw size={Math.round(size * 0.6)} className="tw-spin" /></span>
    <motion.span
      className="ws-flow-ico is-target"
      animate={{ scale: [0.88, 1.06, 0.88], opacity: [0.5, 1, 0.5] }}
      transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
    >
      <ServiceIcon serviceId={serviceId} size={size} />
    </motion.span>
    <em className="ws-flow-label">{label}</em>
  </div>
);

const QUICK: { label: string; target: Target }[] = [
  { label: 'PDF to Word', target: 'word' },
  { label: 'PNG to JPG', target: 'jpg' },
  { label: 'JPG to PDF', target: 'pdf' },
  { label: 'Word to PDF', target: 'pdf' },
  { label: 'Image to text', target: 'txt' },
  { label: 'HEIC to JPG', target: 'jpg' },
];

/* Conversions the idle hero rotates through, one per minute, as a demo of what the app does.
   srcId picks the left-card icon (pdf / word → their icons, anything else → image). */
const SHOWCASE: { srcId: string; src: string; target: Target }[] = [
  { srcId: 'img', src: 'HEIC', target: 'jpg' },
  { srcId: 'pdf', src: 'PDF', target: 'word' },
  { srcId: 'img', src: 'PNG', target: 'webp' },
  { srcId: 'word', src: 'WORD', target: 'pdf' },
  { srcId: 'img', src: 'IMAGE', target: 'pdf' },
  { srcId: 'img', src: 'IMAGE', target: 'txt' },
  { srcId: 'pdf', src: 'PDF', target: 'txt' },
];

/* ---------- page ---------- */

const HomePage = () => {
  const inputRef = useRef<HTMLInputElement>(null);
  const itemsRef = useRef<Item[]>([]);
  const [items, setItems] = useState<Item[]>(() => loadSession<Item[]>('convert.items') ?? []);
  const [selectedId, setSelectedId] = useState(() => loadSession<string>('convert.selected') ?? '');
  const [target, setTarget] = useState<Target>(() => loadSession<Target>('convert.target') ?? 'jpg');
  const [targetMenu, setTargetMenu] = useState(false);
  const [sourceMenu, setSourceMenu] = useState(false);
  const [showDrop, setShowDrop] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [urlOpen, setUrlOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [urlBusy, setUrlBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [batchRunning, setBatchRunning] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [preview, setPreview] = useState<Preview>({ kind: 'none' });
  const [copied, setCopied] = useState(false);
  const [group, setGroup] = useState<{ key: string; running: boolean; progress: number; result?: ToolResult; error?: string } | null>(null);
  const [rotating, setRotating] = useState(true);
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
  useEffect(() => { saveSession('convert.target', target); }, [target]);
  useEffect(() => {
    if (selectedId) saveSession('convert.selected', selectedId);
    else clearSession('convert.selected');
  }, [selectedId]);
  useEffect(() => onSessionReset(() => {
    itemsRef.current.forEach((i) => i.result?.outputs.forEach((o) => { try { URL.revokeObjectURL(o.url); } catch { /* */ } }));
    setItems([]);
    setSelectedId('');
    setPreview({ kind: 'none' });
    setNotice('');
  }), []);

  const patch = useCallback((id: string, change: Partial<Item>) => {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...change } : i)));
  }, []);

  /* ----- adding files ----- */

  const addFiles = useCallback(
    (list: FileList | File[]) => {
      const incoming = Array.from(list);
      if (!incoming.length) return;
      const fresh: Item[] = [];
      const skipped: string[] = [];
      for (const file of incoming) {
        const kind = detectKind(file);
        if (!kind) {
          skipped.push(file.name);
          continue;
        }
        const service = defaultService(file, kind, target);
        fresh.push({
          id: newId(),
          file,
          kind,
          serviceId: service.id,
          options: optionsFor(service),
          status: 'idle',
          progress: 0,
        });
      }
      setNotice(skipped.length ? `Not supported: ${skipped.join(', ')}` : '');
      if (!fresh.length) return;
      setItems((prev) => [...prev, ...fresh]);
      setSelectedId((cur) => cur || fresh[0].id);
      setShowDrop(false);
      setUrlOpen(false);
      setSourceMenu(false);
      for (const item of fresh) {
        if (item.kind === 'pdf') pdfPageCount(item.file).then((pages) => patch(item.id, { pages })).catch(() => {});
        if (item.kind === 'image') imageSize(item.file).then((dims) => dims && patch(item.id, { dims }));
      }
    },
    [target, patch],
  );

  const openPicker = () => inputRef.current?.click();

  /* whole-page drop: no permanent drop box needed */
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth += 1;
      setDragging(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const over = (e: DragEvent) => hasFiles(e) && e.preventDefault();
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      if (e.dataTransfer?.files.length) addFiles(e.dataTransfer.files);
    };
    const paste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length) addFiles(files);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
      window.removeEventListener('paste', paste);
    };
  }, [addFiles]);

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
    if (items.length > 0 || !rotating) return;
    const id = window.setInterval(() => {
      const next = (idxRef.current + 1) % SHOWCASE.length;
      setShowcaseIdx(next);
      setTarget(SHOWCASE[next].target);
    }, 60000);
    return () => window.clearInterval(id);
  }, [items.length, rotating]);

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

  /* ----- previews for the selected file ----- */

  useEffect(() => {
    const file = selected?.file;
    if (!file || !selected) {
      setPreview({ kind: 'none' });
      return;
    }
    let cancelled = false;
    let objectUrl = '';
    if (selected.kind === 'image' && !/\.(heic|heif|tiff?)$/i.test(file.name)) {
      objectUrl = URL.createObjectURL(file);
      setPreview({ kind: 'image', src: objectUrl });
    } else if (selected.kind === 'pdf') {
      const thumbs: string[] = [];
      setPreview({ kind: 'pdf', thumbs: [], pages: selected.pages ?? 0 });
      pdfThumbs(file, 12, (src) => {
        thumbs.push(src);
        if (!cancelled) setPreview((p) => (p.kind === 'pdf' ? { ...p, thumbs: [...thumbs] } : p));
      }, () => cancelled).catch(() => {});
    } else if (selected.kind === 'docx') {
      setPreview({ kind: 'none' });
      docxPreview(file)
        .then((text) => !cancelled && setPreview({ kind: 'docx', text }))
        .catch(() => {});
    } else {
      setPreview({ kind: 'none' });
    }
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  // page count arrives after the preview starts
  useEffect(() => {
    if (selected?.pages) setPreview((p) => (p.kind === 'pdf' ? { ...p, pages: selected.pages! } : p));
  }, [selected?.pages]);

  /* ----- running ----- */

  const revoke = (outputs?: ToolOutput[]) => outputs?.forEach((o) => URL.revokeObjectURL(o.url));

  const runItem = useCallback(
    async (id: string, floorMs = 900) => {
      const item = itemsRef.current.find((i) => i.id === id);
      if (!item || item.status === 'running') return;
      const action = actionOf(serviceFor(item.kind, item.serviceId));
      revoke(item.result?.outputs);
      const startedAt = Date.now();
      // Keep the transition on screen long enough to read, even for instant jobs.
      // A smaller floor is used for Convert all so a long list doesn't crawl.
      const settle = async () => {
        const left = floorMs - (Date.now() - startedAt);
        if (left > 0) await new Promise((r) => window.setTimeout(r, left));
      };
      patch(id, { status: 'running', progress: 2, error: undefined, result: undefined });
      // gentle creep so single-step tools still show motion
      const timer = window.setInterval(() => {
        setItems((prev) =>
          prev.map((i) =>
            i.id === id && i.status === 'running' ? { ...i, progress: Math.min(92, i.progress + (92 - i.progress) * 0.07) } : i,
          ),
        );
      }, 160);
      try {
        const result = await action.run([item.file], {
          options: item.options,
          onProgress: (pct) =>
            setItems((prev) => prev.map((i) => (i.id === id ? { ...i, progress: Math.max(i.progress, pct) } : i))),
        });
        await settle();
        if (!result.outputs.length && result.failures?.length) {
          patch(id, { status: 'error', progress: 0, error: result.failures[0], result: undefined });
        } else {
          patch(id, { status: 'done', progress: 100, result });
        }
      } catch (e) {
        await settle();
        patch(id, { status: 'error', progress: 0, error: e instanceof Error ? e.message : 'Something went wrong.' });
      } finally {
        window.clearInterval(timer);
      }
    },
    [patch],
  );

  const runAll = async () => {
    setBatchRunning(true);
    for (const item of itemsRef.current) {
      if (item.status !== 'done') await runItem(item.id, 300);
    }
    setBatchRunning(false);
  };

  const setService = (id: string, serviceId: string) => {
    const item = itemsRef.current.find((i) => i.id === id);
    if (!item) return;
    const service = serviceFor(item.kind, serviceId);
    revoke(item.result?.outputs);
    patch(id, { serviceId, options: { ...item.options, ...optionsFor(service) }, status: 'idle', progress: 0, result: undefined, error: undefined });
  };

  const changeTarget = (next: Target) => {
    setRotating(false);
    setTarget(next);
    setTargetMenu(false);
    setItems((prev) =>
      prev.map((i) => {
        if (i.status === 'running') return i;
        // Only retarget files the new format actually applies to; leave the rest (e.g. a PDF when target is JPG) as the user set them.
        const s = servicesForFile(i.file, i.kind).find((opt) => opt.id === next);
        if (!s || s.id === i.serviceId) return i;
        revoke(i.result?.outputs);
        return { ...i, serviceId: s.id, options: { ...i.options, ...optionsFor(s) }, status: 'idle', progress: 0, result: undefined, error: undefined };
      }),
    );
  };

  const removeItem = (id: string) => {
    const item = itemsRef.current.find((i) => i.id === id);
    revoke(item?.result?.outputs);
    setItems((prev) => prev.filter((i) => i.id !== id));
    if (selectedId === id) setSelectedId('');
  };

  const clearAll = () => {
    itemsRef.current.forEach((i) => revoke(i.result?.outputs));
    revoke(group?.result?.outputs);
    setItems([]);
    setGroup(null);
    setSelectedId('');
    setShowDrop(false);
  };

  /* merge PDFs / combine images into one PDF */
  const pdfs = items.filter((i) => i.kind === 'pdf');
  const imgs = items.filter((i) => i.kind === 'image');
  const groupSpec =
    pdfs.length > 1
      ? { key: 'merge', label: `Merge ${pdfs.length} PDFs`, actionId: 'merge', files: pdfs.map((i) => i.file) }
      : imgs.length > 1
        ? { key: 'combine', label: `Combine ${imgs.length} images into one PDF`, actionId: 'image-to-pdf', files: imgs.map((i) => i.file) }
        : null;

  const runGroup = async () => {
    if (!groupSpec) return;
    revoke(group?.result?.outputs);
    setGroup({ key: groupSpec.key, running: true, progress: 6 });
    const timer = window.setInterval(
      () => setGroup((g) => (g && g.running ? { ...g, progress: Math.min(92, g.progress + (92 - g.progress) * 0.08) } : g)),
      160,
    );
    try {
      const action = actions.find((a) => a.id === groupSpec.actionId)!;
      const result = await action.run(groupSpec.files, { options: optionsFor({ id: '', label: '', actionId: '' }) });
      setGroup({ key: groupSpec.key, running: false, progress: 100, result });
    } catch (e) {
      setGroup({ key: groupSpec.key, running: false, progress: 0, error: e instanceof Error ? e.message : 'Failed.' });
    } finally {
      window.clearInterval(timer);
    }
  };

  /* ----- downloads ----- */

  const allOutputs = items.flatMap((i) => i.result?.outputs ?? []);
  const downloadZip = async () => {
    setZipping(true);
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
      <button type="button" className="ws-btn" onClick={openPicker}>
        <FileUp size={17} /> Select File
      </button>
      <button type="button" className="ws-btn ws-btn-caret" onClick={() => setSourceMenu((v) => !v)} aria-label="File source">
        <ChevronDown size={17} />
      </button>
      <AnimatePresence>
        {sourceMenu && (
          <motion.div className="ws-menu" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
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
  const selAction = selected ? actionOf(serviceFor(selected.kind, selected.serviceId)) : null;
  const Controls = selAction?.Controls;

  return (
    <main className="ws">
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) addFiles(e.target.files);
          e.target.value = '';
        }}
      />

      <AnimatePresence>
        {dragging && (
          <motion.div className="ws-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <UploadCloud size={44} strokeWidth={1.4} />
            <strong>Drop to add</strong>
          </motion.div>
        )}
      </AnimatePresence>

      <header className={`ws-hero${hasItems ? ' is-compact' : ''}`}>
        <div className="ws-hero-copy">
          <h1>Convert Any File</h1>
          {!hasItems && <p>Drop a file and pick what to turn it into — images and documents, right in your browser.</p>}
        </div>

        <div className="ws-viz">
          <div className="ws-radar" aria-hidden="true"><span /><span /><span /></div>

          <button type="button" className="ws-card" onClick={openPicker} title="Choose files">
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={showcase ? `src-${showcase.src}` : 'any'}
                className="ws-card-face"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.45 }}
              >
                {showcase ? <ServiceIcon serviceId={showcase.srcId} size={26} /> : <FileUp size={26} strokeWidth={1.5} />}
                <strong>{showcase ? showcase.src : 'ANY'}</strong>
              </motion.span>
            </AnimatePresence>
            <ChevronDown size={14} className="ws-card-caret" />
          </button>

          <div className="ws-conv" aria-hidden="true">
            <span className="ws-conv-ring"><RefreshCw size={20} className="ws-conv-spin" /></span>
            <small>TO</small>
          </div>

          <div className="ws-card-wrap" data-menu>
            <button type="button" className="ws-card ws-card-out" onClick={() => { setRotating(false); setTargetMenu((v) => !v); }} aria-haspopup="menu">
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={`tgt-${target}`}
                  className="ws-card-face"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.45 }}
                >
                  <ServiceIcon serviceId={target} size={26} />
                  <strong>{targets.find((t) => t.id === target)?.label.toUpperCase()}</strong>
                </motion.span>
              </AnimatePresence>
              <ChevronDown size={14} className="ws-card-caret" />
            </button>
            <AnimatePresence>
              {targetMenu && (
                <motion.div className="ws-menu ws-menu-right" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
                  {targets.map((t) => (
                    <button key={t.id} type="button" className={t.id === target ? 'is-on' : ''} onClick={() => changeTarget(t.id)}>
                      {t.label}
                      {t.id === target && <Check size={14} />}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </header>

      {notice && <p className="ws-notice" role="alert">{notice}</p>}

      {!hasItems && (
        <motion.section className="ws-drop" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}>
          <UploadCloud size={36} strokeWidth={1.4} className="ws-drop-icon" />
          <h2>Select your file to convert</h2>
          <p>or drop it anywhere on this page</p>
          {sourceMenuEl}
          {urlForm}
          <div className="ws-quick">
            {QUICK.map((q) => (
              <button key={q.label} type="button" onClick={() => { setRotating(false); setTarget(q.target); openPicker(); }}>
                {q.label}
              </button>
            ))}
          </div>
        </motion.section>
      )}

      {hasItems && (
        <div className="ws-grid">
          {/* ---- files ---- */}
          <section className="ws-list" aria-label="Files">
            <div className="ws-list-head">
              <strong>Files <span>{items.length}</span></strong>
              <button type="button" className="ws-ghost" onClick={() => setShowDrop((v) => !v)}>
                <Plus size={15} /> Add files
              </button>
            </div>

            <AnimatePresence initial={false}>
              {showDrop && (
                <motion.div className="ws-adder" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}>
                  <div className="ws-adder-in">
                    <UploadCloud size={22} strokeWidth={1.5} />
                    <span>Drop files here</span>
                    {sourceMenuEl}
                    {urlForm}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <ul>
              <AnimatePresence initial={false}>
                {items.map((item) => {
                  const options = servicesForFile(item.file, item.kind);
                  const isSel = item.id === selected?.id;
                  const outputs = item.result?.outputs ?? [];
                  // Before → after size for the Compress tool.
                  const outBytes = outputs.reduce((n, o) => n + o.blob.size, 0);
                  const compress =
                    item.serviceId === 'compress' && item.status === 'done' && outBytes
                      ? { before: item.file.size, after: outBytes, pct: Math.round((1 - outBytes / item.file.size) * 100) }
                      : null;
                  return (
                    <motion.li
                      key={item.id}
                      layout
                      initial={{ opacity: 0, y: 12, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, x: -24 }}
                      transition={{ duration: 0.22 }}
                      className={`ws-file${isSel ? ' is-selected' : ''} is-${item.status}`}
                      onClick={() => setSelectedId(item.id)}
                    >
                      <div className="ws-file-top">
                        <span className="ws-file-icon"><FileIcon file={item.file} /></span>
                        <div className="ws-file-info">
                          <span className="ws-file-name" title={item.file.name}>{item.file.name}</span>
                          <span className="ws-file-meta">
                            {formatSize(item.file.size)}
                            {item.pages ? ` · ${item.pages} page${item.pages === 1 ? '' : 's'}` : ''}
                            {item.dims ? ` · ${item.dims.width}×${item.dims.height}` : ''}
                          </span>
                        </div>
                        <button type="button" className="ws-x" onClick={(e) => { e.stopPropagation(); removeItem(item.id); }} aria-label={`Remove ${item.file.name}`}>
                          <X size={16} />
                        </button>
                      </div>

                      <div className="ws-file-row" onClick={(e) => e.stopPropagation()}>
                        <span className="ws-to">to</span>
                        {items.length === 1 ? (
                          <div className="ws-chips" role="radiogroup" aria-label="Convert to">
                            {options.map((s) => (
                              <button key={s.id} type="button" role="radio" aria-checked={s.id === item.serviceId} className={s.id === item.serviceId ? 'is-on' : ''} onClick={() => setService(item.id, s.id)} disabled={item.status === 'running'}>
                                {s.label}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <select className="ws-select" value={item.serviceId} onChange={(e) => setService(item.id, e.target.value)} disabled={item.status === 'running'} aria-label={`Convert ${item.file.name} to`}>
                            {options.map((s) => (
                              <option key={s.id} value={s.id}>{s.label}</option>
                            ))}
                          </select>
                        )}
                        <button type="button" className="ws-go" onClick={() => runItem(item.id)} disabled={item.status === 'running'}>
                          {item.status === 'running' ? <Loader2 size={15} className="tw-spin" /> : item.status === 'done' ? 'Again' : 'Convert'}
                        </button>
                      </div>

                      <AnimatePresence>
                        {item.status === 'running' && (
                          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
                            <ConvertFlow file={item.file} serviceId={item.serviceId} label={serviceFor(item.kind, item.serviceId).label} />
                          </motion.div>
                        )}
                      </AnimatePresence>

                      {item.status !== 'idle' && (
                        <div className="ws-bar" role="progressbar" aria-valuenow={Math.round(item.progress)} aria-valuemin={0} aria-valuemax={100}>
                          <motion.i
                            className={item.status === 'running' ? 'is-live' : ''}
                            animate={{ width: `${item.status === 'error' ? 100 : item.progress}%` }}
                            transition={{ ease: 'easeOut', duration: 0.3 }}
                            style={item.status === 'error' ? { background: '#f25c54' } : undefined}
                          />
                          <b>{item.status === 'error' ? 'Failed' : item.status === 'done' ? 'Done' : `${Math.round(item.progress)}%`}</b>
                        </div>
                      )}
                      {item.error && <p className="ws-err">{item.error}</p>}
                      {item.status === 'done' && item.result?.failures?.map((f) => <p key={f} className="ws-err">{f}</p>)}
                      {compress && (
                        <div className="ws-save" onClick={(e) => e.stopPropagation()}>
                          <span>{formatSize(compress.before)} <ArrowRight size={13} /> {formatSize(compress.after)}</span>
                          <b className={compress.pct > 0 ? 'is-down' : 'is-up'}>
                            {compress.pct > 0 ? `saved ${compress.pct}%` : compress.pct === 0 ? 'same size' : `+${-compress.pct}% larger`}
                          </b>
                        </div>
                      )}
                      {outputs.length > 0 && (
                        <div className="ws-outs" onClick={(e) => e.stopPropagation()}>
                          {outputs.slice(0, 4).map((o) => (
                            <a key={o.url} href={o.url} download={o.name} title={o.name}>
                              <Download size={14} /> <span>{o.name}</span> <small>{formatSize(o.blob.size)}</small>
                            </a>
                          ))}
                          {outputs.length > 4 && <span className="ws-more">+{outputs.length - 4} more in ZIP</span>}
                        </div>
                      )}
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>

            {groupSpec && (
              <div className="ws-group">
                <div>
                  <strong>{groupSpec.label}</strong>
                  {group?.key === groupSpec.key && (group.running || group.result || group.error) && (
                    <div className="ws-bar">
                      <motion.i className={group.running ? 'is-live' : ''} animate={{ width: `${group.error ? 100 : group.progress}%` }} style={group.error ? { background: '#f25c54' } : undefined} />
                      <b>{group.error ? 'Failed' : group.running ? `${Math.round(group.progress)}%` : 'Done'}</b>
                    </div>
                  )}
                  {group?.error && <p className="ws-err">{group.error}</p>}
                  {group?.result?.outputs.map((o) => (
                    <a key={o.url} className="ws-outlink" href={o.url} download={o.name}><Download size={14} /> {o.name}</a>
                  ))}
                </div>
                <button type="button" className="ws-go" onClick={runGroup} disabled={group?.running}>
                  {group?.running ? <Loader2 size={15} className="tw-spin" /> : 'Run'}
                </button>
              </div>
            )}

            <div className="ws-actions">
              <button type="button" className="ws-btn ws-btn-solid" onClick={runAll} disabled={batchRunning || items.every((i) => i.status === 'done')}>
                {batchRunning ? <><Loader2 size={16} className="tw-spin" /> Converting…</> : `Convert ${items.length > 1 ? 'all' : ''}`.trim()}
              </button>
              {allOutputs.length > 1 && (
                <button type="button" className="ws-btn ws-btn-line" onClick={downloadZip} disabled={zipping}>
                  <Archive size={16} /> {zipping ? 'Zipping…' : `ZIP (${allOutputs.length})`}
                </button>
              )}
              <button type="button" className="ws-ghost" onClick={clearAll}><Trash2 size={15} /> Clear</button>
              {doneCount > 0 && <span className="ws-count">{doneCount}/{items.length} done</span>}
            </div>
          </section>

          {/* ---- preview & settings ---- */}
          <aside className="ws-side">
            {selected && (
              <>
                <div className="ws-panel">
                  <div className="ws-panel-head">
                    <span>Preview</span>
                    {preview.kind === 'pdf' && preview.pages > 0 && <em>{preview.pages} page{preview.pages === 1 ? '' : 's'}</em>}
                    {selected.dims && preview.kind === 'image' && <em>{selected.dims.width}×{selected.dims.height}</em>}
                  </div>
                  <div className="ws-preview">
                    {preview.kind === 'image' && <img src={preview.src} alt={selected.file.name} />}
                    {preview.kind === 'pdf' && (
                      preview.thumbs.length ? (
                        <>
                          <img className="ws-page-main" src={preview.thumbs[0]} alt="Page 1" />
                          {preview.thumbs.length > 1 && (
                            <div className="ws-pages">
                              {preview.thumbs.slice(1).map((src, i) => (
                                <figure key={src.slice(-24) + i}><img src={src} alt={`Page ${i + 2}`} /><figcaption>{i + 2}</figcaption></figure>
                              ))}
                              {preview.pages > 12 && <span className="ws-more">+{preview.pages - 12} more</span>}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="ws-empty"><Loader2 size={20} className="tw-spin" /></div>
                      )
                    )}
                    {preview.kind === 'docx' && <pre>{preview.text || 'No text.'}</pre>}
                    {preview.kind === 'none' && (
                      <div className="ws-empty">
                        <FileIcon file={selected.file} size={44} />
                        <span>{selected.file.name.split('.').pop()?.toUpperCase()} · {formatSize(selected.file.size)}</span>
                      </div>
                    )}
                  </div>
                </div>

                {Controls && (
                  <div className="ws-panel">
                    <div className="ws-panel-head"><span>Settings</span><em>{serviceFor(selected.kind, selected.serviceId).label}</em></div>
                    <div className="ws-settings">
                      <Controls
                        options={selected.options}
                        set={(change) => patch(selected.id, { options: { ...selected.options, ...change }, status: selected.status === 'running' ? 'running' : 'idle', progress: selected.status === 'running' ? selected.progress : 0 })}
                      />
                    </div>
                  </div>
                )}

                {selected.status === 'running' && (
                  <motion.div className="ws-panel ws-working" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                    <div className="ws-panel-head"><span>Converting</span><em>{Math.round(selected.progress)}%</em></div>
                    <ConvertFlow file={selected.file} serviceId={selected.serviceId} label={serviceFor(selected.kind, selected.serviceId).label} size={40} />
                    <div className="ws-bar ws-bar-lg"><motion.i className="is-live" animate={{ width: `${selected.progress}%` }} /></div>
                  </motion.div>
                )}

                {selected.result?.text && (
                  <div className="ws-panel">
                    <div className="ws-panel-head">
                      <span>Text</span>
                      <button type="button" className="ws-ghost" onClick={() => copyText(selected.result!.text!)}>
                        {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <textarea className="ws-text" readOnly value={selected.result.text} />
                  </div>
                )}
              </>
            )}
          </aside>
        </div>
      )}

      <footer className="ws-foot">
        <span>Images and PDFs convert on your device.</span>
        <Link to="/about">About</Link>
      </footer>
    </main>
  );
};

export default HomePage;
