/** Passport and visa photos: add a photo, choose the country, download. The face is found by itself, and never changed. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Download, IdCard, RotateCw, ScanFace, ShieldCheck, SlidersHorizontal, Trash2, Undo2, UserRound, UserRoundX } from 'lucide-react';
import { saveFinished } from '../api/saving';
import { noteDone } from '../workspace/activity';
import { Choice, Field, NumberBox } from '../workspace/fields';
import type { Box } from '../workspace/images';
import { Info } from '../workspace/Info';
import { PageTop } from '../workspace/PageTop';
import { hintsFor, poseHints, type Hint } from '../workspace/passport/checks';
import { frameFor, layout, passportProblem, ruleFor, sizeFor, startPassport, type Head, type Paper, type Passport } from '../workspace/passport/frame';
import type { Made } from '../workspace/passport/make';
import { Checks, Facts, HeadStage, One, Sheet, Shown, Where, fileHints } from '../workspace/passport/parts';
import { shapeOf } from '../workspace/passport/rules';
import { useFace } from '../workspace/passport/useFace';
import { DropAnywhere, PhotoButtons, StartBox } from '../workspace/PhotoDrop';
import { size } from '../workspace/plan';
import { Side } from '../workspace/Side';
import { YourFiles } from '../workspace/YourFiles';
import { clearSession, loadSession, onSessionReset, saveSession } from '../workspace/session';
import { detectKind } from '../workspace/toolActions';
import { usePageTitle } from '../workspace/usePageTitle';

const LINE = 'Cut to the size your country asks for.';
type Ready = Made & { key: string; file: File | null; url: string };
const small = (b: Box, k: number): Box => ({ x: b.x / k, y: b.y / k, width: b.width / k, height: b.height / k });

/** Makes the file as soon as everything is known, so the button only has to hand it over. */
function useMade(file: File | null, job: Passport, key: string) {
  const [made, setMade] = useState<Ready | null>(null);
  const [failed, setFailed] = useState({ key: '', text: '' });
  useEffect(() => {
    if (!key) return undefined;
    let gone = false;
    const wait = window.setTimeout(async () => {
      try {
        const { makePassport } = await import('../workspace/passport/make');
        const done = await makePassport(file, job);
        if (!gone) setMade({ ...done, key, file, url: URL.createObjectURL(done.blob) });
      } catch (e) { if (!gone) setFailed({ key, text: e instanceof Error ? e.message : 'The photo could not be made.' }); }
    }, 300);
    return () => { gone = true; window.clearTimeout(wait); };
  }, [file, key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (made) URL.revokeObjectURL(made.url); }, [made]);
  return { made: made && made.key === key && made.file === file ? made : null, failed: key && failed.key === key ? failed.text : '' };
}

const PassportPage = () => {
  usePageTitle('Passport photo', LINE);
  const [file, setFile] = useState<File | null>(() => loadSession<File>('passport.file') ?? null);
  const [o, setO] = useState<Passport>(() => loadSession<Passport>('passport.options') ?? startPassport);
  const [fixing, setFixing] = useState(false);
  const [error, setError] = useState('');
  const kept = useRef(new WeakSet<Blob>());
  useEffect(() => { if (file) saveSession('passport.file', file); else clearSession('passport.file'); saveSession('passport.options', o); }, [file, o]);

  const set = (change: Partial<Passport>) => setO((now) => ({ ...now, ...change }));
  const clear = () => { setFile(null); setO(startPassport); setFixing(false); setError(''); };
  useEffect(() => onSessionReset(clear), []);
  const add = ([next]: File[]) => {
    if (detectKind(next) !== 'image') { setError(`${next.name} is not a photo.`); return; }
    setError(''); setFixing(false); setFile(next); set({ head: null, turn: null });
  };

  const rule = ruleFor(o);
  const making = rule?.way === 'make';
  const { state, problem, photo, full, k, turn, face, others, guess } = useFace(file, o.turn);
  const looking = state === 'opening' || state === 'looking';
  // Where the head is: as someone put it, as it was found, or a guess when this browser cannot look.
  const head = useMemo<Head | null>(() => o.head ?? (face ? { x: face.x * k, top: (rule?.hair ? face.hair : face.crown) * k, chin: face.chin * k } : state === 'unsure' ? guess : null), [o.head, face, k, rule?.hair, state, guess]);
  const job = { ...o, turn, head, photo: full };
  const missing = state === 'none' && !o.head && (!rule || making);
  const wrong = rule && file && !looking && !missing ? passportProblem(job) : '';
  const spot = making && head && full ? frameFor(rule, head, full) : null;
  const to = spot && !wrong ? sizeFor(rule!, spot.frame) : null;
  const ready = Boolean(rule && rule.way !== 'office' && (rule.way === 'studio' || (file && !looking && !missing && !wrong)));
  const key = ready ? JSON.stringify([rule, making && head, rule!.way !== 'studio' && turn, o.sheetFor, o.copies]) : '';
  const { made, failed } = useMade(rule?.way === 'studio' ? null : file, job, key);
  const sheet = making && rule.mm && o.sheetFor !== 'none' ? layout(o.sheetFor, rule.mm, Number(o.copies) || undefined) : null;

  const [seen, setSeen] = useState<Hint[]>([]);
  const looks = JSON.stringify([to && spot, rule?.back]);
  useEffect(() => {
    if (!to || !photo || !head) { setSeen([]); return undefined; }
    const wait = window.setTimeout(() => setSeen(hintsFor(photo, small(spot!.frame, k), { x: head.x / k, top: head.top / k, chin: head.chin / k }, /^plain white$/i.test(rule!.back), face ? face.hair : undefined)), 120);
    return () => window.clearTimeout(wait);
  }, [looks, photo]); // eslint-disable-line react-hooks/exhaustive-deps
  const checks = to && spot && photo ? [{ name: 'Size', fine: !to.soft, text: to.soft }, ...seen, ...(face ? poseHints(face, others, small(spot.frame, k)) : [])]
    : rule?.way === 'whole' && face && photo ? poseHints(face, others, { x: 0, y: 0, width: photo.width, height: photo.height }) : [];
  const own = rule && !making && file && full ? fileHints(rule, file, full) : [];

  const keep = () => { if (made && !kept.current.has(made.blob)) { kept.current.add(made.blob); const files = [{ name: made.name, blob: made.blob }]; void saveFinished(files, 'other'); void noteDone('passport-photo', made.did, `${rule!.country} ${rule!.label}`.trim(), files); } };
  const what = rule?.way === 'studio' ? 'the rules' : sheet ? 'the sheet' : 'photo';
  const save = made ? (
    <a className="ws-btn ph-save" href={made.url} download={made.name} onClick={keep}><Download size={17} aria-hidden="true" /> Download {what} <small>{made.name.split('.').pop()!.toUpperCase()}, {size(made.blob.size)}</small></a>
  ) : <button type="button" className="ws-btn ph-save" disabled><Download size={17} aria-hidden="true" /> Download {what}</button>;
  const asks = rule?.way === 'studio' && (rule.px || rule.kb); // a finished file can only be checked against pixels or kilobytes

  const label = !rule ? 'PASSPORT' : rule.mm ? `${rule.mm.map((v) => Math.round(v)).join(' × ')} MM` : shapeOf(rule) === 1 ? 'SQUARE' : 'PASSPORT';
  const where = <fieldset className="ws-settings ph-fields"><Where options={o} set={set} /></fieldset>;
  const another = <PhotoButtons quiet button="New photo" onFiles={add} />;
  const byHand = () => { const start = head ?? guess; if (start) { set({ head: start }); setFixing(true); } };
  return (
    <main className="ws">
      <DropAnywhere art="passport" onFiles={add} />
      <PageTop title="Passport photo" line={LINE} Icon={ScanFace} from={{ Icon: UserRound, label: 'PHOTO' }} to={{ Icon: IdCard, label }} />
      {(error || problem) && <p className="ws-notice" role="alert">{error || problem}</p>}
      {!file || problem ? (
        <div className="ws-grid is-start">
          {rule?.way === 'office' ? <StartBox art="passport" title="No photo needed"><p className="ph-why">{rule.notes![0]}</p>{where}</StartBox>
            : rule?.way === 'studio' ? <StartBox art="passport" title="Go to a photographer" info="They only accept a photo from a professional. Take the rules along, so the size is right the first time.">{where}{failed && <p className="ph-stop">{failed}</p>}{save}{asks && <PhotoButtons quiet button="Check a file" onFiles={add} />}</StartBox>
              : <StartBox art="passport" title="Add your photo" info="Best taken by someone else, in front of a plain wall, with some room around the head." action={<PhotoButtons button="Add photo" onFiles={add} />}>{where}</StartBox>}
          {rule && rule.id !== 'own' ? <Side title="Rules" empty={false}><Facts rule={rule} /></Side> : <YourFiles />}
        </div>
      ) : (
        <div className={`ws-grid ph${rule ? '' : ' is-open'}`}>
          <section className="ws-panel pe ph-view" aria-label="Your photo">
            <div className="ph-top">
              {to && rule!.mm ? <Choice<Paper> label="What you get" value={o.sheetFor} onChange={(sheetFor) => { setFixing(false); set({ sheetFor, copies: '' }); }} options={[['none', 'Photo'], ['4x6', '4 × 6'], ['a4', 'A4'], ['letter', 'Letter']]} /> : <span title={file.name}>{file.name}</span>}
              <button type="button" className="ws-ghost" onClick={clear}><Trash2 size={14} aria-hidden="true" /> Clear</button>
            </div>
            {!photo || !full ? <div className="tl-stage pe-wait" role="status"><span className="route-spin" aria-hidden="true" />Opening…</div>
              : making && head && (fixing || wrong) ? <HeadStage name={file.name} photo={photo} full={full} rule={rule} head={head} onHead={(h) => set({ head: h, turn })} />
                : to && spot ? <div className="tl-stage">{sheet?.spots.length ? <Sheet key={o.sheetFor} photo={photo} frame={small(spot.frame, k)} plan={sheet} mm={rule!.mm!} /> : <One key={rule!.id} photo={photo} frame={small(spot.frame, k)} across={rule!.mm ? `${rule!.mm[0]} mm` : `${to.width} px`} down={rule!.mm ? `${rule!.mm[1]} mm` : `${to.height} px`} />}</div>
                  : (
                    <div className="tl-stage"><div className={`tl-crop${looking ? ' is-looking' : missing ? ' is-missing' : ''}`}>
                      <Shown photo={photo} name={file.name} />
                      {!looking && face && <i className="ph-face" aria-hidden="true" style={{ left: `${(face.box.x / photo.width) * 100}%`, top: `${(face.crown / photo.height) * 100}%`, width: `${(face.box.width / photo.width) * 100}%`, height: `${((face.chin - face.crown) / photo.height) * 100}%` }} />}
                    </div></div>
                  )}
            {looking && photo && <p className="ph-say" role="status"><ScanFace size={16} aria-hidden="true" /> Looking for the face…</p>}
            {missing && <div className="ph-say is-stop" role="alert"><UserRoundX size={18} aria-hidden="true" /> <b>No face found</b><Info about="photos that work">Use a clear photo of one person who looks at the camera, with good light on the face.</Info></div>}
            {!missing && wrong && <p className="ph-say is-stop" role="alert">{wrong}</p>}
            {state === 'unsure' && making && !o.head && !wrong && <p className="ph-say is-stop" role="status">Please check the cut. This browser could not look for the face.</p>}
            {!rule && !looking && !missing && <p className="ph-say" role="status"><Check size={16} aria-hidden="true" /> Face found. Now {o.country === 'own' ? 'type the size' : o.country ? 'choose what it is for' : 'choose the country'}.</p>}
            {!looking && (
              <div className="ph-bar">
                {another}
                {missing && making && guess && <button type="button" className="ws-ghost" onClick={byHand}><SlidersHorizontal size={14} aria-hidden="true" /> Set by hand</button>}
                {making && !missing && !wrong && !fixing && <button type="button" className="ws-ghost" onClick={byHand}><SlidersHorizontal size={14} aria-hidden="true" /> Adjust</button>}
                {fixing && !wrong && <button type="button" className="ws-ghost is-main" onClick={() => setFixing(false)}><Check size={14} aria-hidden="true" /> Done</button>}
                {o.head && (face || missing) && <button type="button" className="ws-ghost" onClick={() => { set({ head: null }); setFixing(false); }}><Undo2 size={14} aria-hidden="true" /> Undo</button>}
                {rule?.way !== 'studio' && <button type="button" className="ws-ghost" onClick={() => { set({ turn: (turn + 90) % 360, head: null }); setFixing(false); }}><RotateCw size={14} aria-hidden="true" /> Turn</button>}
              </div>
            )}
            {!looking && checks.length + own.length > 0 && <Checks list={[...own, ...checks]} />}
          </section>
          <section className="ws-panel qr-form ph-side" aria-label="Country and download">
            {where}
            {rule && rule.id !== 'own' && <Facts rule={rule} />}
            {rule?.way === 'office' && <p className="ph-why">No photo needed. {rule.notes![0]}</p>}
            {sheet && <div className="ws-settings ph-copies"><Field label={`Photos on it, up to ${sheet.most}`}><NumberBox value={o.copies} placeholder={String(sheet.most)} max={sheet.most} onChange={(copies) => set({ copies })} /></Field><Info about="printing">Print at 100%, not “fit to page”. Then measure the 50 mm line on the sheet before you cut.</Info></div>}
            {rule && rule.way !== 'office' && save}
            {failed && <p className="ph-stop" role="alert">{failed}</p>}
            {made?.notes.map((n) => <p key={n} className="ph-stop">{n}</p>)}
          </section>
        </div>
      )}
      <p className="tl-safe"><ShieldCheck size={16} aria-hidden="true" /><span>Done here, on your device.</span><Info about="your photo">The face is found and the photo is cut on this device. The finished photo goes online only if you chose that on your account page. The face and the background are never changed, because many countries refuse edited photos.</Info></p>
    </main>
  );
};
export default PassportPage;
