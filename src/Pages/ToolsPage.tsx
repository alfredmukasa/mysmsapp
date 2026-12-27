import React, { useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { Plus, RotateCcw, Wrench } from 'lucide-react';
import { handOver } from '../workspace/handoff';
import { Preview } from '../workspace/Preview';
import { groups, inGroup, kindOf, toolById, tools as all, toolsFor, type Group, type Kind } from '../workspace/tools/catalog';
import { StageProvider, ToolHero, useStage } from '../workspace/tools/Hero';
import { DropBox, DropCover, FileRows, aboutFile, useFiles } from '../workspace/tools/kit';
import { ToolPicker } from '../workspace/tools/Picker';
import { useDrop } from '../workspace/useDrop';
import { usePageTitle } from '../workspace/usePageTitle';

/* ---- a file first, then the tool ---- */

type Tray = { accept: string; kinds: Kind[]; ask: string; pick: string };
const TRAYS: Record<string, Tray> = {
  all: { accept: '', kinds: ['pdf', 'word', 'picture'], ask: 'Select your files to see what you can do', pick: 'Choose files' },
  pdf: { accept: '.pdf,application/pdf', kinds: ['pdf'], ask: 'Select your PDFs, then pick what to do', pick: 'Choose PDFs' },
  word: { accept: '.docx,.pdf,application/pdf', kinds: ['word', 'pdf'], ask: 'Select your Word files or PDFs', pick: 'Choose files' },
  pictures: { accept: 'image/*,.heic,.heif,.tif,.tiff', kinds: ['picture'], ask: 'Select your pictures, then pick what to do', pick: 'Choose pictures' },
};
const WHAT: Record<Kind, [string, string]> = { pdf: ['this PDF', 'these PDFs'], word: ['this Word file', 'these Word files'], picture: ['this picture', 'these pictures'] };
const POPULAR = ['merge-pdf', 'compress-pdf', 'pdf-to-word', 'resize-picture', 'picture-to-pdf', 'qr-code'].map((id) => toolById(id)!);
const anything = { takes: () => true, want: 'files', multiple: true };

/** Shows what can be done with the chosen files. The tool that is picked opens with them already in it. */
const TrayBox = ({ id, group }: { id: string; group?: Group }) => {
  const tray = TRAYS[id];
  const { files, notice, add, remove, move, clear } = useFiles(`tray.${id}`, anything);
  const [shownId, setShownId] = useState('');
  const pick = useStage()?.pick;
  const dragging = useDrop(add);
  const shown = files.find((p) => p.id === shownId) ?? files[0];
  if (!shown) {
    const mine = group ? inGroup(group.id) : all;
    return (
      <>
        <DropCover on={dragging} />
        <DropBox accept={tray.accept} multiple label={tray.pick} ask={tray.ask} onFiles={add} quick={!group ? POPULAR : mine.length > 5 ? mine.slice(0, 5) : []}>
          <ToolPicker list={mine} label="What do you want to do?" />
        </DropBox>
        {id === 'word' && <p className="tl-none">For Excel, PowerPoint and older Word files, use <Link to="/">Convert</Link>.</p>}
      </>
    );
  }
  const kind = kindOf(shown.file);
  const same = files.map((p) => p.file).filter((f) => kindOf(f) === kind);
  const fits = kind ? toolsFor(kind) : [];
  // On a page for one kind of tool, those come first.
  const list = group ? [...fits.filter((t) => t.group === group.id), ...fits.filter((t) => t.group !== group.id)] : fits;
  return (
    <>
      <DropCover on={dragging} />
      {notice && <p className="ws-notice" role="alert">{notice}</p>}
      <div className="ws-grid">
        <section className="ws-list" aria-label="Files">
          <div className="ws-list-head">
            <strong>Files <span>{files.length}</span></strong>
            <button type="button" className="ws-ghost" onClick={() => pick?.current?.()}><Plus size={15} /> Add files</button>
            <Adder accept={tray.accept} onFiles={add} />
          </div>
          <FileRows files={files} shown={shown.id} onShow={setShownId} busy={false} onMove={move} onRemove={remove} />
          {/* The choices open by themselves: they are what someone who brings a file is looking for. */}
          <section className="tl-can" aria-label="What you can do">
            {kind ? <ToolPicker key={kind} opened list={same.length > 1 ? list.filter((t) => t.many) : list} files={same} first={shown.file} label={`What do you want to do with ${WHAT[kind][same.length > 1 ? 1 : 0]}?`} />
              : <p className="tl-none">This kind of file opens in Convert, which handles Excel, PowerPoint, older Word files and camera photos. <Link to="/" onClick={() => handOver('convert', [shown.file])}>Open it in Convert</Link></p>}
          </section>
          <button type="button" className="ws-ghost tl-again" onClick={clear}><RotateCcw size={14} /> Start again</button>
        </section>
        <aside className="ws-side"><Preview key={shown.id} file={shown.file} about={aboutFile(shown.file)} /></aside>
      </div>
    </>
  );
};
/** The file picker behind “Add files”, which the card at the top opens too. */
const Adder = ({ accept, onFiles }: { accept: string; onFiles: (files: File[]) => void }) => {
  const input = React.useRef<HTMLInputElement>(null);
  const pick = useStage()?.pick;
  useEffect(() => { if (!pick) return undefined; pick.current = () => input.current?.click(); return () => { pick.current = null; }; }, [pick]);
  return <input ref={input} type="file" hidden accept={accept} multiple onChange={(e) => { if (e.target.files?.length) onFiles(Array.from(e.target.files)); e.target.value = ''; }} />;
};

/* ---- the page ---- */

/** The cards at the top show one tool after another, as a taste of what is here. */
const Top = ({ group }: { group?: Group }) => {
  const { files, pick } = useStage()!;
  const list = group ? inGroup(group.id) : all;
  const [turn, setTurn] = useState(0);
  const still = files.length > 0;
  useEffect(() => {
    if (still || matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = setInterval(() => { if (!document.hidden) setTurn((n) => n + 1); }, 4500);
    return () => clearInterval(timer);
  }, [still]);
  const tool = list[turn % list.length];
  return (
    <ToolHero title={group?.title ?? 'All tools'} line={group?.line ?? 'Pick a tool, or start with your file.'} from={tool.from} to={tool.to} Icon={still ? Wrench : tool.Icon} small={still}
      onPick={() => pick.current?.()} next={tool} files={files} />
  );
};

/** Every tool, or those of one kind. They are in the drop-down inside the box for files. */
const ToolsPage = ({ group }: { group?: Group }) => {
  usePageTitle(group?.title ?? 'All tools', group?.line ?? 'Free tools for PDFs, Word files, pictures and QR codes. Most run on your own device.');
  return (
    <main className="ws tl">
      <StageProvider>
        <Top group={group} />
        <nav className="tl-groups" aria-label="Kinds of tools">
          <NavLink to="/tools" end>All</NavLink>
          {groups.map((g) => <NavLink key={g.id} to={`/tools/${g.id}`}>{g.label}</NavLink>)}
        </nav>
        <TrayBox id={group?.id ?? 'all'} group={group} />
      </StageProvider>
    </main>
  );
};
export default ToolsPage;
