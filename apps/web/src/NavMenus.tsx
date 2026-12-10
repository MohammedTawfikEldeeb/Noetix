import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Download, FileText, Globe, LogOut, Presentation, Settings2, StickyNote, CreditCard } from 'lucide-react';
import { YouTubeIcon } from './shared';
import { localePath, t } from './i18n';

/** Closes on an outside click or Escape. */
export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) close(); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open, close]);
  return ref;
}

const PRODUCT_ITEMS: { href: string; icon: ReactNode; tone: string; name: () => string; text: () => string }[] = [
  { href: '/youtube-summarizer', icon: <YouTubeIcon size={18}/>, tone: 'rose', name: () => 'YouTube', text: () => t('Summary, transcript, highlights') },
  { href: '/web-page-summarizer', icon: <Globe size={18}/>, tone: 'sky', name: () => t('Web pages'), text: () => t('Summaries of any article') },
  { href: '/pdf-summarizer', icon: <FileText size={18}/>, tone: 'mint', name: () => t('PDFs'), text: () => t('Page-cited answers, scanned PDFs') },
  { href: '/#slides', icon: <Presentation size={18}/>, tone: 'yellow', name: () => t('Slides'), text: () => t('Make a deck in 10 styles') },
  { href: '/#web-pages', icon: <StickyNote size={18}/>, tone: 'plain', name: () => t('Notes and highlights'), text: () => t('Seven colors, timestamped notes') },
  { href: '/notion-obsidian-export', icon: <Download size={18}/>, tone: 'plain', name: () => t('Export'), text: () => t('Markdown, PDF, PowerPoint, Notion') },
];

/** "Product": every feature in one place, so a new feature is one more row here, not another link. */
export function ProductMenu() {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  return (
    <div className="nav-menu" ref={ref}>
      <button type="button" className="nav-menu-button" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((value) => !value)}>
        {t('Product')}<ChevronDown size={14} aria-hidden="true"/>
      </button>
      {open && <div className="nav-menu-panel" role="menu">
        {PRODUCT_ITEMS.map((item) => (
          <a key={item.href} className="nav-menu-item" role="menuitem" href={localePath(item.href)} onClick={() => setOpen(false)}>
            <span className={`nav-menu-chip ${item.tone}`}>{item.icon}</span>
            <span><b>{item.name()}</b><small>{item.text()}</small></span>
          </a>
        ))}
      </div>}
    </div>
  );
}

/** Preferences, plan and sign out behind one avatar. */
export function AccountMenu({ avatar, email, onSignOut }: { avatar: ReactNode; email?: string; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  return (
    <div className="nav-menu nav-account-menu" ref={ref}>
      <button type="button" className="nav-avatar-button" aria-expanded={open} aria-haspopup="true" aria-label={t('My account')} onClick={() => setOpen((value) => !value)}>
        {avatar}<ChevronDown size={13} aria-hidden="true"/>
      </button>
      {open && <div className="nav-menu-panel nav-menu-account" role="menu">
        {email && <div className="nav-menu-email" dir="ltr">{email}</div>}
        <a role="menuitem" href="/account/preferences"><Settings2 size={15}/>{t('Preferences')}</a>
        <a role="menuitem" href="/account/billing"><CreditCard size={15}/>{t('My account')}</a>
        <button type="button" role="menuitem" onClick={onSignOut}><LogOut size={15}/>{t('Sign out')}</button>
      </div>}
    </div>
  );
}
