import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  CirclePlay,
  Files,
  Image as ImageIcon,
  type LucideIcon,
  MessageSquareText,
  ScanText,
  ShieldCheck,
} from 'lucide-react';
import { WorkspaceHeader } from '../workspace/Chrome';

type Destination = {
  to: string;
  id: string;
  name: string;
  action: string;
  detail: string;
  icon: LucideIcon;
};

const destinations: Destination[] = [
  {
    to: '/tools/documents',
    id: '01 / File tools',
    name: 'File workspace',
    action: 'Open file tools',
    detail: 'Merge, split, compress and convert PDF documents.',
    icon: Files,
  },
  {
    to: '/tools/images',
    id: '02 / Images',
    name: 'Image tools',
    action: 'Open image tools',
    detail: 'Convert image formats and prepare files for sharing.',
    icon: ImageIcon,
  },
  {
    to: '/tools/text',
    id: '03 / Text',
    name: 'Image to text',
    action: 'Extract text',
    detail: 'Pull readable text from images and scanned documents.',
    icon: ScanText,
  },
  {
    to: '/video-downloader',
    id: '04 / Video',
    name: 'Video tools',
    action: 'Open video tools',
    detail: 'Open a supported video link and choose an output.',
    icon: CirclePlay,
  },
  {
    to: '/messages',
    id: '05 / Messages',
    name: 'Message studio',
    action: 'Open messages',
    detail: 'Start with a template or write your own personal message.',
    icon: MessageSquareText,
  },
];

const HomePage = () => (
  <main className="ws-home">
    <WorkspaceHeader
      overline="Your workspace"
      title="Your everyday workspace."
      description="Convert a file, write a personal message, or save a video from a direct link."
    />
    <div className="ws-section-label">
      <span>Quick start</span>
      <span>{destinations.length} tools</span>
    </div>
    <section className="ws-home-grid" aria-label="Workspace tools">
      {destinations.map(({ to, id, name, action, detail, icon: Icon }) => (
        <Link key={to} to={to} className="ws-panel ws-launch-card">
          <div className="ws-launch-top">
            <span className="ws-tile">
              <Icon size={22} strokeWidth={1.7} />
            </span>
          </div>
          <p className="ws-kicker">{id}</p>
          <h2>{name}</h2>
          <p className="ws-launch-description">{detail}</p>
          <span className="ws-launch-action">
            {action}
            <ArrowUpRight size={16} strokeWidth={1.6} />
          </span>
        </Link>
      ))}
    </section>
    <footer className="ws-footer">
      <span>
        <ShieldCheck size={15} /> File conversions run on your device.
      </span>
      <Link to="/about">About</Link>
    </footer>
  </main>
);

export default HomePage;
