import React, { Suspense, lazy } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { useConfig } from '../api/client';
import { groupById, inGroup, toolById, type Tool } from '../workspace/tools/catalog';
import { StageProvider, ToolHero, useStage } from '../workspace/tools/Hero';
import { usePageTitle } from '../workspace/usePageTitle';
import ToolsPage from './ToolsPage';

const pdf = () => import('../workspace/tools/PdfTools');
const picture = () => import('../workspace/tools/PictureTools');
/** Each tool is fetched when someone opens it. */
const SCREENS: Record<string, React.LazyExoticComponent<React.ComponentType>> = {
  'merge-pdf': lazy(() => pdf().then((m) => ({ default: m.MergePdf }))),
  'split-pdf': lazy(() => pdf().then((m) => ({ default: m.SplitPdf }))),
  'arrange-pdf': lazy(() => import('../workspace/tools/ArrangePdf')),
  'compress-pdf': lazy(() => pdf().then((m) => ({ default: m.CompressPdf }))),
  'rotate-pdf': lazy(() => pdf().then((m) => ({ default: m.RotatePdf }))),
  'number-pdf': lazy(() => pdf().then((m) => ({ default: m.NumberPdf }))),
  'bates-numbers': lazy(() => pdf().then((m) => ({ default: m.BatesPdf }))),
  'watermark-pdf': lazy(() => pdf().then((m) => ({ default: m.WatermarkPdf }))),
  'pdf-to-text': lazy(() => pdf().then((m) => ({ default: m.PdfToText }))),
  'pdf-to-word': lazy(() => pdf().then((m) => ({ default: m.PdfToWord }))),
  'word-to-pdf': lazy(() => pdf().then((m) => ({ default: m.WordToPdf }))),
  'resize-picture': lazy(() => picture().then((m) => ({ default: m.ResizePicture }))),
  'crop-picture': lazy(() => import('../workspace/tools/CropPicture')),
  'compress-picture': lazy(() => picture().then((m) => ({ default: m.CompressPicture }))),
  'convert-picture': lazy(() => picture().then((m) => ({ default: m.ConvertPicture }))),
  'rotate-picture': lazy(() => picture().then((m) => ({ default: m.RotatePicture }))),
  'picture-to-pdf': lazy(() => picture().then((m) => ({ default: m.PictureToPdf }))),
  'picture-to-text': lazy(() => picture().then((m) => ({ default: m.PictureToText }))),
  'qr-code': lazy(() => import('../workspace/tools/QrCode')),
};

const PLACE = { app: 'Cloud', drive: 'Google Drive' } as const;
/** True for everyone, including people who asked us to keep their finished files. */
const Privacy = ({ tool }: { tool: Tool }) => {
  const to = useConfig()?.user?.saveTo;
  const kept = to && to !== 'device' && tool.id !== 'qr-code' ? PLACE[to] : null;
  return (
    <p className="tl-safe">
      <ShieldCheck size={16} aria-hidden="true" />
      <span>{tool.id === 'qr-code' ? 'Your code is made on your device. What you type is not sent anywhere.' : kept ? <>The work happens on your device. The finished file is then saved to {kept}, as you chose on your <Link to="/account">account</Link> page.</> : 'The work happens on your device, so your files are not uploaded.'}{tool.id === 'word-to-pdf' && ' Only “Exact copy” sends the file to our converter.'}</span>
    </p>
  );
};

/** The top of the page. It gets out of the way once there are files to work on. */
const Top = ({ tool }: { tool: Tool }) => {
  const { files, pick, faces } = useStage()!;
  const group = groupById(tool.group)!;
  const all = inGroup(group.id);
  const back = all.length > 1 ? { to: `/tools/${group.id}`, label: group.title } : { to: '/tools', label: 'All tools' };
  return (
    <ToolHero title={tool.title} line={tool.line} from={faces?.from ?? tool.from} to={faces?.to ?? tool.to} Icon={tool.Icon} small={files.length > 0}
      onPick={tool.takes && (() => pick.current?.())} choices={all} now={tool.id} files={files} back={back} />
  );
};

const One = ({ tool }: { tool: Tool }) => {
  usePageTitle(tool.title, tool.line);
  const Screen = SCREENS[tool.id];
  return (
    <main className="ws tl">
      <StageProvider tool={tool}>
        <Top tool={tool} />
        <Suspense fallback={<div className="route-loading" role="status"><span className="route-spin" aria-hidden="true" />Loading…</div>}><Screen /></Suspense>
        <Privacy tool={tool} />
      </StageProvider>
    </main>
  );
};

/** `/tools/pdf` is a group and `/tools/merge-pdf` is a tool. A group with a single tool, such as Web, is that tool. */
const ToolPage = () => {
  const { id } = useParams();
  const group = groupById(id);
  const only = group && inGroup(group.id).length === 1 ? inGroup(group.id)[0] : undefined;
  if (group && !only) return <ToolsPage key={group.id} group={group} />;
  const tool = only ?? toolById(id);
  return tool ? <One key={tool.id} tool={tool} /> : <Navigate to="/tools" replace />;
};
export default ToolPage;
