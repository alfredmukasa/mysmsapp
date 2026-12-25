import React from 'react';
import { NavLink } from 'react-router-dom';
import { signInUrl, signOutUrl, useConfig } from '../api/client';
import {
  CirclePlay,
  Info,
  LayoutGrid,
  LogIn,
  LogOut,
  type LucideIcon,
  MessageSquareText,
  PenLine,
} from 'lucide-react';

type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
};

const links: NavItem[] = [
  { to: '/', label: 'Convert', icon: LayoutGrid, end: true },
  { to: '/video-downloader', label: 'Video', icon: CirclePlay },
  { to: '/messages', label: 'Messages', icon: PenLine },
];

export function AppNav() {
  const config = useConfig();
  // Only a hosted copy with sign-in set up has anything to show here. Reads the page at click time.
  const session = config?.hosted && config.signIn ? (config.user ? 'out' : 'in') : null;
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
      {session === 'in' && (
        <a className="ws-rail-about ws-rail-session" href={signInUrl()} onClick={(e) => { e.currentTarget.href = signInUrl(); }}>
          <LogIn size={17} strokeWidth={1.7} /> Sign in
        </a>
      )}
      {session === 'out' && (
        <a className="ws-rail-about ws-rail-session" href={signOutUrl()} title={config?.user?.email}>
          <LogOut size={17} strokeWidth={1.7} /> Sign out
        </a>
      )}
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
