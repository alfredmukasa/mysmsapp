import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  CirclePlay,
  Info,
  LayoutGrid,
  type LucideIcon,
  MessageSquareText,
  PenLine,
  Wrench,
} from 'lucide-react';

type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
};

const links: NavItem[] = [
  { to: '/', label: 'Home', icon: LayoutGrid, end: true },
  { to: '/tools', label: 'Tools', icon: Wrench },
  { to: '/video-downloader', label: 'Video', icon: CirclePlay },
  { to: '/messages', label: 'Messages', icon: PenLine },
];

export function AppNav() {
  return (
    <header className="ws-shell-header">
      <a className="ws-skip" href="#workspace-start">
        Skip to workspace
      </a>
      <NavLink className="ws-brand" to="/" end>
        <span className="ws-brand-icon">
          <MessageSquareText size={17} strokeWidth={1.8} />
        </span>
        <span>
          My SMS App
          <small className="ws-brand-caption">Everyday tools</small>
        </span>
      </NavLink>
      <span className="ws-rail-label">Workspace</span>
      <nav className="ws-top" aria-label="Main navigation">
        {links.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end}>
            <Icon size={19} strokeWidth={1.7} />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
      <NavLink className="ws-rail-about" to="/about">
        <Info size={17} strokeWidth={1.7} /> About
      </NavLink>
    </header>
  );
}

type WorkspaceHeaderProps = {
  overline: string;
  title: string;
  description?: string;
  children?: React.ReactNode;
};

export function WorkspaceHeader({ overline, title, description, children }: WorkspaceHeaderProps) {
  return (
    <header className="ws-header">
      <div>
        <p className="ws-kicker">{overline}</p>
        <h1>{title}</h1>
        {description ? <p className="ws-subtitle">{description}</p> : null}
      </div>
      {children}
    </header>
  );
}
