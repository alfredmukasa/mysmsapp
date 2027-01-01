import React from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { withNext } from './account';
import { Logo } from './Logo';
import { useConfig } from '../api/client';
import { setTheme, useTheme } from './theme';
import {
  ArrowLeft,
  ChevronsDownUp,
  CirclePlay,
  CircleUserRound,
  LayoutGrid,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  QrCode,
  type LucideIcon,
  PenLine,
  ScanLine,
  Share,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react';

type NavItem = {
  to: string;
  label: string;
  /** The rest of the name, where there is room for it. */
  more?: string;
  icon: LucideIcon;
  end?: boolean;
};

const links: NavItem[] = [
  { to: '/', label: 'Convert', icon: LayoutGrid, end: true },
  { to: '/compress', label: 'Compress', icon: ChevronsDownUp },
  { to: '/scan', label: 'Scan', more: ' a document', icon: ScanLine },
  { to: '/qr-code', label: 'QR code', icon: QrCode },
  { to: '/video-downloader', label: 'Video', icon: CirclePlay },
  { to: '/messages', label: 'Messages', icon: PenLine },
];

/** Where files can be shared, that comes second. */
const sharing: NavItem[] = [links[0], { to: '/share', label: 'Share', more: ' files', icon: Share }, ...links.slice(1)];

const Tools = ({ of }: { of: NavItem[] }) => (
  <nav className="ws-top" aria-label="Main navigation">
    {of.map(({ to, label, more, icon: Icon, end }) => (
      <NavLink key={to} to={to} end={end}>
        <Icon size={19} strokeWidth={1.7} />
        <span>{label}{more && <span className="ws-more-name">{more}</span>}</span>
      </NavLink>
    ))}
  </nav>
);

const Brand = () => (
  <NavLink className="ws-brand" to="/" end>
    <Logo />
    <span>
      Stationarry
      <small className="ws-brand-caption">Everyday tools</small>
    </span>
  </NavLink>
);

/** Signed-in people reach their account here; sign-in lives in the top bar. */
function Mine() {
  const config = useConfig();
  if (!config?.signIn || !config.user) return null;
  return (
    <div className="ws-rail-foot">
      {config.user.admin && <NavLink className="ws-rail-about" to="/settings"><SlidersHorizontal size={17} strokeWidth={1.7} /><span>Admin</span></NavLink>}
      <NavLink className="ws-rail-about" to="/account" title={config.user.email}><CircleUserRound size={17} strokeWidth={1.7} /><span>Account</span></NavLink>
    </div>
  );
}

const RAIL = 'mysms.rail';
/** The sidebar with its names, or only its icons. public/theme.js puts the choice back before the page is drawn. */
function useRail(): [boolean, () => void] {
  const [icons, setIcons] = React.useState(() => document.documentElement.dataset.rail === 'icons');
  const turn = () => {
    if (icons) delete document.documentElement.dataset.rail;
    else document.documentElement.dataset.rail = 'icons';
    try { localStorage.setItem(RAIL, icons ? 'names' : 'icons'); } catch { /* storage is off: it lasts until the page is left */ }
    setIcons(!icons);
  };
  return [icons, turn];
}

/** A sidebar on a computer. On phones and tablets a button at the top opens the same menu from the side. */
export function AppNav() {
  const config = useConfig();
  const tools = config?.sharing ? sharing : links;
  const [icons, turn] = useRail();
  const drawer = React.useRef<HTMLDialogElement>(null);
  // A tap in it closes it. So does going back, which no tap announces, and a window that grows until the sidebar is there.
  React.useEffect(() => {
    const shut = () => drawer.current?.close();
    const wide = window.matchMedia('(min-width: 1025px)');
    window.addEventListener('popstate', shut); wide.addEventListener('change', shut);
    return () => { window.removeEventListener('popstate', shut); wide.removeEventListener('change', shut); };
  }, []);
  const tap = (e: React.MouseEvent<HTMLDialogElement>) => { if (e.target === e.currentTarget || (e.target as Element).closest('a, button')) e.currentTarget.close(); };
  const Turn = icons ? PanelLeftOpen : PanelLeftClose;
  const turnName = icons ? 'Show names' : 'Show only icons';
  return (
    <header className="ws-shell-header">
      <a className="ws-skip" href="#workspace-start">
        Skip to workspace
      </a>
      <button type="button" className="ws-theme ws-open" aria-label="Open menu" aria-haspopup="dialog" onClick={() => drawer.current?.showModal()}><Menu size={22} strokeWidth={1.8} aria-hidden="true" /></button>
      <Brand />
      <div className="ws-rail-label">
        <span>Workspace</span>
        <button type="button" className="ws-theme" aria-label={turnName} title={turnName} onClick={turn}><Turn size={18} strokeWidth={1.7} aria-hidden="true" /></button>
      </div>
      <Tools of={tools} />
      <Mine />
      <dialog ref={drawer} className="ws-drawer" aria-label="Menu" onClick={tap}>
        <div>
          <span className="ws-drawer-head"><Brand /><button type="button" className="ws-theme" aria-label="Close menu"><X size={20} strokeWidth={1.8} aria-hidden="true" /></button></span>
          <Tools of={tools} />
          <nav className="ws-drawer-more" aria-label="About this site"><Link to="/pricing">Pricing</Link><Link to="/about">About</Link><Link to="/docs">Docs</Link></nav>
          <Mine />
        </div>
      </dialog>
    </header>
  );
}

function ThemeSwitch() {
  const light = useTheme() === 'light';
  const Icon = light ? Moon : Sun;
  const name = light ? 'Dark theme' : 'Light theme';
  return <button type="button" className="ws-theme" aria-label={name} title={name} onClick={() => setTheme(light ? 'dark' : 'light')}><Icon size={18} strokeWidth={1.8} aria-hidden="true" /></button>;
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
        <NavLink className="ws-topbar-more" to="/pricing">Pricing</NavLink>
        <NavLink className="ws-topbar-more" to="/about">About</NavLink>
        <NavLink className="ws-topbar-more" to="/docs">Docs</NavLink>
      </span>
      <span className="ws-topbar-group ws-topbar-right">
        <ThemeSwitch />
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
        <Logo />
        <span>Stationarry<small className="ws-brand-caption">Everyday tools</small></span>
      </NavLink>
    </header>
  );
}

/** Above a file that somebody was sent: only whose site this is. */
export const OpenHeader = () => (
  <header className="auth-header"><Link className="ws-brand" to="/"><Logo /><span>Stationarry</span></Link></header>
);

/** Rests on the bottom of the screen when a page is short, and follows the content when it is long. */
export function Footer() {
  const { pathname } = useLocation();
  return (
    <footer className="ws-foot">
      <span>{pathname === '/' ? 'Pictures, PDFs, Word, Excel and email convert on your device.' : `© ${new Date().getFullYear()} Stationarry`}</span>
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
