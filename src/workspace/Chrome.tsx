import React from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { withNext } from './account';
import { useConfig } from '../api/client';
import { groups, toolById } from './tools/catalog';
import {
  ArrowLeft,
  CirclePlay,
  CircleUserRound,
  LayoutGrid,
  Wrench,
  type LucideIcon,
  MessageSquareText,
  PenLine,
  SlidersHorizontal,
} from 'lucide-react';

type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
};

const links: NavItem[] = [
  { to: '/', label: 'Convert', icon: LayoutGrid, end: true },
  { to: '/tools', label: 'Tools', icon: Wrench },
  { to: '/video-downloader', label: 'Video', icon: CirclePlay },
  { to: '/messages', label: 'Messages', icon: PenLine },
];

export function AppNav() {
  const config = useConfig();
  const { pathname } = useLocation();
  const here = pathname.startsWith('/tools/') ? pathname.slice('/tools/'.length) : '';
  const group = toolById(here)?.group ?? here;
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
          <React.Fragment key={to}>
            <NavLink to={to} end={end}>
              <Icon size={19} strokeWidth={1.7} />
              <span>{label}</span>
            </NavLink>
            {/* The kinds of tools, on a computer only. On a phone they are at the top of the tools page. */}
            {to === '/tools' && (
              <span className="ws-kinds">
                {groups.map((g) => <Link key={g.id} to={`/tools/${g.id}`} aria-current={g.id === group ? 'true' : undefined}>{g.title}</Link>)}
              </span>
            )}
          </React.Fragment>
        ))}
      </nav>
      {/* About and Docs live in the top bar now; the sidebar stays focused on the tools. */}
      {/* Signed-in people reach their account here; sign-in lives in the top bar. */}
      {config?.signIn && config.user && (
        <div className="ws-rail-foot">
          {config.user.admin && (
            <NavLink className="ws-rail-about ws-rail-admin" to="/settings">
              <SlidersHorizontal size={17} strokeWidth={1.7} /> Admin
            </NavLink>
          )}
          <NavLink className="ws-rail-about ws-rail-session" to="/account" title={config.user.email}>
            <CircleUserRound size={17} strokeWidth={1.7} /> Account
          </NavLink>
        </div>
      )}
    </header>
  );
}

/** Beside the sidebar on a computer; part of the one slim bar at the top on phones and tablets. */
export function TopBar() {
  const config = useConfig();
  const { pathname } = useLocation();
  // At the very top the bar is clear so the hero shows through; once the page scrolls, a soft
  // fade appears behind it so content dissolves under the links instead of colliding with them.
  const [scrolled, setScrolled] = React.useState(false);
  React.useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return (
    <nav className={`ws-topbar${scrolled ? ' is-scrolled' : ''}`} aria-label="Site navigation and account">
      <span className="ws-topbar-group ws-topbar-left">
        <NavLink to="/pricing">Pricing</NavLink>
        <NavLink className="ws-topbar-more" to="/about">About</NavLink>
        <NavLink className="ws-topbar-more" to="/docs">Docs</NavLink>
      </span>
      <span className="ws-topbar-group ws-topbar-right">
        {config?.signIn && (config.user ? <NavLink to="/account">Account</NavLink> : (
          <>
            <NavLink to={withNext('/signin', pathname)}>Sign in</NavLink>
            <NavLink className="is-main" to={withNext('/signup', pathname)}>Sign up</NavLink>
          </>
        ))}
      </span>
    </nav>
  );
}

/** The only chrome on the sign-in pages: a back button and the brand, nothing else. */
export function AuthHeader() {
  const navigate = useNavigate();
  return (
    <header className="auth-header">
      <button type="button" className="auth-back" aria-label="Go back" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}>
        <ArrowLeft size={18} strokeWidth={1.8} />
      </button>
      <NavLink className="ws-brand" to="/" end>
        <span className="ws-brand-icon"><MessageSquareText size={17} strokeWidth={1.8} /></span>
        <span>My SMS App<small className="ws-brand-caption">Everyday tools</small></span>
      </NavLink>
    </header>
  );
}

/** Rests on the bottom of the screen when a page is short, and follows the content when it is long. */
export function Footer() {
  const { pathname } = useLocation();
  return (
    <footer className="ws-foot">
      <span>{pathname === '/' ? 'Pictures, PDFs and Word files convert on your device.' : `© ${new Date().getFullYear()} My SMS App`}</span>
      <nav aria-label="Footer"><Link to="/pricing">Pricing</Link><Link to="/about">About</Link><Link to="/docs">Docs</Link><Link to="/terms">Terms</Link><Link to="/refunds">Refunds</Link></nav>
    </footer>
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
