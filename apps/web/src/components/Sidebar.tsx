import { EXTENSION_LIVE } from '../lib/supabase';
import { t } from '../i18n';
import { useEffect, useRef, useState, type ComponentType, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { avatarUrl, displayName, signOut, useAuth } from '../lib/auth';
import { getBillingMe, listLibrary, reviewQueue, type BillingMe, type LibraryItem } from '../lib/api';
import { useNotion } from '../lib/notion';
import { isPhone, usePhone } from '../lib/phone';
import { Link, useRouter } from '../lib/router';
import { CreditMeter, WelcomeGift } from './Credits';
import { MARKS } from './ExportDialog';
import { LanguagePicker } from './LanguagePicker';
import { LogoMark, Wordmark } from './Logo';
import {
  IconBoard, IconBolt, IconCards, IconGlobe, IconLibrary, IconLogin, IconLogout, IconMenu, IconPanel, IconPdf, IconPlus, IconQuiz, IconSelector, IconSettings, IconSlides, IconStar, IconX, IconYouTube,
} from './icons';

type Item = { to: string; label: string; icon: ComponentType<{ size?: number }>; match: (p: string) => boolean; badge?: ReactNode };

const LEARN: Item[] = [
  { to: '/youtube', label: 'YouTube', icon: IconYouTube, match: (p) => p.startsWith('/youtube') },
  { to: '/pdf', label: 'PDF', icon: IconPdf, match: (p) => p.startsWith('/pdf') },
  // Web pages are studied in the extension; until it is live the page says it is coming.
  { to: '/web', label: t('Web page'), icon: IconGlobe, match: (p) => p.startsWith('/web'), badge: EXTENSION_LIVE ? null : <span className="nav-hint label">{t('Soon')}</span> },
];

/** Where a library item opens: its own page, or for pasted text its slides. */
export function itemPath(it: LibraryItem): string | null {
  if (it.source_type === 'youtube') return `/youtube/${it.source_id}`;
  if (it.source_type === 'pdf') return `/pdf/${it.source_id}`;
  if (it.url.startsWith('https://noetixhub.com/text/')) return `/slides?content=${it.id}`;
  return null;
}

let cachedPlan: BillingMe | null = null;

export function Sidebar() {
  const { path } = useRouter();
  const { session } = useAuth();
  // Open by default, so the sections show; the user's own choice is kept. Small screens start collapsed.
  const phone = usePhone();
  const [narrow, setNarrow] = useState(() => {
    const saved = localStorage.getItem('noetix.v2.sidebar');
    return saved ? saved === 'collapsed' : window.innerWidth < 1024;
  });
  // A phone has the whole list in a drawer, with names.
  const collapsed = narrow && !phone;
  const [plan, setPlan] = useState<BillingMe | null>(cachedPlan);
  const [recent, setRecent] = useState<LibraryItem[]>([]);
  const [due, setDue] = useState(0);
  const notion = useNotion(Boolean(session));

  useEffect(() => {
    if (!session || cachedPlan) return;
    getBillingMe().then((p) => { cachedPlan = p; setPlan(p); }).catch(() => undefined);
  }, [session]);

  // The last things opened, and the cards due, follow the user around the app.
  const area = path.split('/')[1] ?? '';
  useEffect(() => {
    if (!session) return;
    listLibrary({ limit: 3 }).then((r) => setRecent(r.items)).catch(() => undefined);
    reviewQueue(undefined, 1).then((q) => setDue(q.dueCount)).catch(() => undefined);
  }, [session, area]);

  const toggle = () => {
    const next = !narrow;
    setNarrow(next);
    localStorage.setItem('noetix.v2.sidebar', next ? 'collapsed' : 'open');
  };

  const create: Item[] = [
    { to: '/board', label: t('Whiteboard'), icon: IconBoard, match: (p) => p.startsWith('/board') },
    { to: '/slides', label: t('Slides'), icon: IconSlides, match: (p) => p.startsWith('/slides') },
    { to: '/flashcards', label: t('Flashcards'), icon: IconCards, match: (p) => p.startsWith('/flashcards'), badge: due > 0 ? <span className="nav-badge" title={t('{n} cards due', { n: due })}>{due > 99 ? '99+' : due}</span> : null },
    { to: '/quizzes', label: t('Quizzes'), icon: IconQuiz, match: (p) => p.startsWith('/quizzes') },
  ];
  const link = ({ to, label, icon: Icon, match, badge }: Item) => (
    <Link key={to} to={to} className={`nav-item${match(path) ? ' active' : ''}`} aria-current={match(path) ? 'page' : undefined} title={collapsed ? label : undefined}>
      <Icon size={19} /><span className="label">{label}</span>{badge}
    </Link>
  );

  const pages = (
    <>
      {link({ to: '/library', label: t('Library'), icon: IconLibrary, match: (p) => p.startsWith('/library') })}
      {session && !collapsed && recent.length > 0 && (
        <div className="nav-recent">
          {recent.map((it) => {
            const to = itemPath(it);
            return to
              ? <Link key={it.id} to={to} dir="auto" className={path === to ? 'active' : undefined}>{it.title}</Link>
              : <a key={it.id} href={it.url} target="_blank" rel="noopener noreferrer" dir="auto">{it.title}</a>;
          })}
        </div>
      )}
      <div className="nav-label">{t('Learn')}</div>
      {LEARN.map(link)}
      <div className="nav-label">{t('Create')}</div>
      {create.map(link)}
      {session && (
        <>
          <div className="nav-label">{t('Apps')}</div>
          <Link to="/apps" className={`nav-item nav-app${path === '/apps' ? ' active' : ''}`} title={collapsed ? 'Notion' : undefined}>
            <span className="nav-app-mark">{MARKS.notion}</span><span className="label">Notion</span>
            {notion && (notion.connected
              ? <span className="nav-dot on" title={t('Connected')} aria-label={t('Connected')} />
              : <span className="nav-hint label">{t('Connect')}</span>)}
          </Link>
          <Link to="/apps" className="nav-item nav-app" title={collapsed ? 'Obsidian' : undefined}>
            <span className="nav-app-mark">{MARKS.obsidian}</span><span className="label">Obsidian</span>
            <span className="nav-hint label">{t('On device')}</span>
          </Link>
        </>
      )}
    </>
  );
  const signIn = `/login?next=${encodeURIComponent(path)}`;
  const legal = (
    <div className="side-links">
      <Link to="/privacy">{t('Privacy')}</Link><Link to="/terms">{t('Terms')}</Link><Link to="/contact">{t('Contact')}</Link>
    </div>
  );

  if (phone) {
    return (
      <header className="phone-bar">
        <PhoneMenu>
          <nav aria-label={t('Main')} className="nav">{pages}</nav>
          <div className="drawer-bottom">
            {session && <CreditMeter collapsed={false} planId={plan?.plan.id} />}
            <LanguagePicker />
            {legal}
          </div>
        </PhoneMenu>
        <Link to="/" className="brand" aria-label={t('Noetix home')}><LogoMark /><Wordmark /></Link>
        <span className="spacer" />
        {session ? (
          <>
            <WelcomeGift />
            <NewMenu collapsed={false} />
            <AccountMenu collapsed={false} plan={plan} />
          </>
        ) : <Link to={signIn} className="btn dark">{t('Sign in')}</Link>}
      </header>
    );
  }

  return (
    <nav aria-label={t("Main")} className={`sidebar${collapsed ? ' collapsed' : ''}`}>
      <div className="sidebar-top">
        <Link to="/" className="brand" aria-label={t("Noetix home")}><LogoMark /><span className="label"><Wordmark /></span></Link>
        <button className="icon-btn sm collapse" onClick={toggle} aria-label={collapsed ? t('Expand the sidebar') : t('Collapse the sidebar')} aria-expanded={!collapsed}><IconPanel size={15} /></button>
      </div>
      {session && <NewMenu collapsed={collapsed} />}
      <div className="nav">{pages}</div>
      <div className="sidebar-bottom">
        {session && <CreditMeter collapsed={collapsed} planId={plan?.plan.id} />}
        {session && <WelcomeGift />}
        {session ? <AccountMenu collapsed={collapsed} plan={plan} /> : (
          <>
            <LanguagePicker compact={collapsed} />
            <Link to={signIn} className="btn dark block" title={collapsed ? t('Sign in') : undefined} aria-label={t('Sign in')}>{collapsed ? <IconLogin size={17} /> : t('Sign in')}</Link>
            {!collapsed && legal}
          </>
        )}
      </div>
    </nav>
  );
}

/** All the pages on a phone: a drawer from the side the text starts at. */
function PhoneMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { path } = useRouter();
  const button = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const from = button.current;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.lang-menu')) setOpen(false); };
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', esc);
    drawer.current?.focus();
    drawer.current?.querySelector('.nav-item.active')?.scrollIntoView({ block: 'nearest' });
    return () => {
      document.body.style.overflow = before;
      document.removeEventListener('keydown', esc);
      from?.focus({ preventScroll: true });
    };
  }, [open]);
  // A link to the page that is open already changes no path, and closes the drawer all the same.
  const followed = (e: MouseEvent) => { if ((e.target as Element).closest('a')) setOpen(false); };
  return (
    <>
      <button ref={button} type="button" className="icon-btn" onClick={() => setOpen(true)} aria-label={t('Menu')} aria-haspopup="dialog" aria-expanded={open}><IconMenu size={18} /></button>
      {open && createPortal(
        <>
          <div className="sheet-back drawer-back" onClick={() => setOpen(false)} />
          <div ref={drawer} className="drawer" role="dialog" aria-modal="true" aria-label={t('Menu')} tabIndex={-1} onClick={followed}>
            <div className="drawer-top">
              <Link to="/" className="brand" aria-label={t('Noetix home')}><LogoMark /><Wordmark /></Link>
              <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label={t('Close')}><IconX size={17} /></button>
            </div>
            {children}
          </div>
        </>,
        document.body,
      )}
    </>
  );
}

/** A menu fixed to the window next to its button, so the sidebar never clips it; closes on a click away or Escape.
 * On a phone it comes up from the bottom of the screen (see `.side-menu` in app.css), and needs no place. */
function usePopover(side: 'up' | 'down', collapsed: boolean) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const toggle = () => {
    const r = button.current?.getBoundingClientRect();
    if (isPhone()) setPlace({});
    else if (r && !open) {
      const rtl = document.documentElement.dir === 'rtl';
      const vertical: CSSProperties = side === 'down'
        ? { top: collapsed ? r.top : r.bottom + 6 }
        : { bottom: Math.max(8, window.innerHeight - (collapsed ? r.bottom : r.top - 6)) };
      const horizontal: CSSProperties = collapsed
        ? (rtl ? { right: window.innerWidth - r.left + 8 } : { left: r.right + 8 })
        : (rtl ? { right: window.innerWidth - r.right } : { left: r.left });
      setPlace({ ...vertical, ...horizontal, width: collapsed ? 240 : Math.max(220, r.width) });
    }
    setOpen((v) => !v);
  };
  useEffect(() => {
    if (!open) return;
    const { innerWidth } = window;
    // A phone's address bar comes and goes, which changes the height only.
    const close = () => { if (window.innerWidth !== innerWidth) setOpen(false); };
    // The language list opens on top of the account menu; a click in it is not a click away.
    const away = (e: PointerEvent) => {
      const target = e.target as Element;
      if (!button.current?.contains(target) && !menu.current?.contains(target) && !target.closest?.('.lang-menu, .sheet-back')) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.lang-menu')) setOpen(false); };
    window.addEventListener('resize', close);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { window.removeEventListener('resize', close); document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return { open, setOpen, toggle, place, button, menu };
}

/** "New": start studying something, or make slides, flashcards or a quiz. */
function NewMenu({ collapsed }: { collapsed: boolean }) {
  const pop = usePopover('down', collapsed);
  const { path } = useRouter();
  useEffect(() => pop.setOpen(false), [path]); // eslint-disable-line react-hooks/exhaustive-deps
  const entries: { to: string; label: string; icon: ReactNode }[] = [
    { to: '/youtube', label: t('Study a YouTube video'), icon: <IconYouTube size={17} /> },
    { to: '/pdf', label: t('Study a PDF'), icon: <IconPdf size={17} /> },
    { to: '/board', label: t('Explain on whiteboard'), icon: <IconBoard size={17} /> },
    { to: '/slides', label: t('Make slides'), icon: <IconSlides size={17} /> },
    { to: '/flashcards?new=1', label: t('Make flashcards'), icon: <IconCards size={17} /> },
    { to: '/quizzes?new=1', label: t('Make a quiz'), icon: <IconQuiz size={17} /> },
  ];
  return (
    <>
      <button ref={pop.button} type="button" className="btn primary block new-btn" onClick={pop.toggle} aria-haspopup="menu" aria-expanded={pop.open} title={collapsed ? t('New') : undefined} aria-label={t('New')}>
        <IconPlus size={17} /><span className="label">{t('New')}</span>
      </button>
      {pop.open && createPortal(
        <>
          <div className="sheet-back" onClick={() => pop.setOpen(false)} />
          <div ref={pop.menu} className="side-menu" role="menu" style={pop.place}>
            {entries.map((e) => <Link key={e.to} to={e.to} role="menuitem" onClick={() => pop.setOpen(false)}>{e.icon}{e.label}</Link>)}
          </div>
        </>,
        document.body,
      )}
    </>
  );
}

/** The user's name opens a menu: preferences, language, credits, the legal pages and sign out. */
function AccountMenu({ collapsed, plan }: { collapsed: boolean; plan: BillingMe | null }) {
  const { session } = useAuth();
  const { navigate, path } = useRouter();
  const pop = usePopover('up', collapsed);
  useEffect(() => pop.setOpen(false), [path]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = displayName(session);
  const avatar = avatarUrl(session);
  const planName = plan ? t('{plan} plan', { plan: plan.plan.name }) : '';
  const out = async () => {
    pop.setOpen(false);
    await signOut().catch(() => undefined);
    navigate('/', { replace: true });
  };
  return (
    <>
      <button ref={pop.button} type="button" className="user-row" onClick={pop.toggle} aria-haspopup="menu" aria-expanded={pop.open} aria-label={name} title={collapsed ? name : undefined}>
        <span className="avatar">{avatar ? <img src={avatar} alt="" referrerPolicy="no-referrer" /> : name.slice(0, 1).toUpperCase()}</span>
        <span className="who label"><span>{name}</span><span>{planName || ' '}</span></span>
        <span className="label user-row-caret"><IconSelector size={15} /></span>
      </button>
      {pop.open && createPortal(
        <>
          <div className="sheet-back" onClick={() => pop.setOpen(false)} />
          <div ref={pop.menu} className="side-menu" role="menu" style={pop.place}>
            <div className="side-menu-who"><b dir="auto">{name}</b><span>{planName}</span></div>
            <Link to="/preferences" role="menuitem"><IconSettings size={17} />{t('Preferences')}</Link>
            <div className="side-menu-lang"><LanguagePicker /></div>
            <Link to="/pricing#credits" role="menuitem"><IconBolt size={17} />{t('Buy credits')}</Link>
            {plan?.plan.id !== 'ultimate' && <Link to="/pricing" role="menuitem"><IconStar size={17} />{t('Upgrade')}</Link>}
            <hr />
            <div className="side-menu-links">
              <Link to="/privacy">{t('Privacy')}</Link><Link to="/terms">{t('Terms')}</Link><Link to="/contact">{t('Contact')}</Link>
            </div>
            <button type="button" role="menuitem" onClick={() => void out()}><IconLogout size={17} />{t('Sign out')}</button>
          </div>
        </>,
        document.body,
      )}
    </>
  );
}

/** A plan change elsewhere (checkout, cancel) should show in the sidebar. */
export function forgetPlan() {
  cachedPlan = null;
}
