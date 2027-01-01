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
  IdCard,
  LayoutGrid,
  Moon,
  QrCode,
  type LucideIcon,
  PenLine,
  Plus,
  ScanLine,
  Share,
  SlidersHorizontal,
  Sun,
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
  { to: '/passport-photo', label: 'Passport', more: ' photo', icon: IdCard },
  { to: '/compress', label: 'Compress', icon: ChevronsDownUp },
  { to: '/scan', label: 'Scan', more: ' a document', icon: ScanLine },
  { to: '/qr-code', label: 'QR code', icon: QrCode },
  { to: '/video-downloader', label: 'Video', icon: CirclePlay },
  { to: '/messages', label: 'Messages', icon: PenLine },
];

/** Where files can be shared, that takes the place of the passport photo. */
const sharing = links.map((l): NavItem => (l.to === '/passport-photo' ? { to: '/share', label: 'Share', more: ' files', icon: Share } : l));

/** A phone has room for this many, and a plus with the rest behind it. */
const ON_A_PHONE = 3;

export function AppNav() {
  const config = useConfig();
  const { pathname } = useLocation();
  const more = React.useRef<HTMLDialogElement>(null);
  // A tap in it closes it. Going back does too, which no tap announces.
  React.useEffect(() => {
    const shut = () => more.current?.close();
    window.addEventListener('popstate', shut);
    return () => window.removeEventListener('popstate', shut);
  }, []);
  const tools = config?.sharing ? sharing : links;
  const rest = tools.slice(ON_A_PHONE);
  return (
    <header className="ws-shell-header">
      <a className="ws-skip" href="#workspace-start">
        Skip to workspace
      </a>
      <NavLink className="ws-brand" to="/" end>
        <Logo />
        <span>
          Stationarry
          <small className="ws-brand-caption">Everyday tools</small>
        </span>
      </NavLink>
      <span className="ws-rail-label">Workspace</span>
      <nav className="ws-top" aria-label="Main navigation">
        {tools.map(({ to, label, more: full, icon: Icon, end }, i) => (
          <NavLink key={to} to={to} end={end} className={i < ON_A_PHONE ? undefined : 'is-more'}>
            <Icon size={19} strokeWidth={1.7} />
            <span>{label}{full && <span className="ws-more-name">{full}</span>}</span>
          </NavLink>
        ))}
        <button type="button" className={`ws-plus${rest.some((l) => l.to === pathname) ? ' is-on' : ''}`} aria-label="More tools" aria-haspopup="dialog" onClick={() => more.current?.showModal()}><span><Plus size={28} strokeWidth={2.2} aria-hidden="true" /></span></button>
      </nav>
      <dialog ref={more} className="ws-tools" aria-label="More tools" onClick={(e) => e.currentTarget.close()}>
        {rest.map(({ to, label, more: full, icon: Icon }) => <NavLink key={to} to={to}><Icon size={26} strokeWidth={1.6} aria-hidden="true" />{label}{full}</NavLink>)}
      </dialog>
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
        <NavLink to="/pricing">Pricing</NavLink>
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
