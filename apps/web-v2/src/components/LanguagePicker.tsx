import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { LOCALES, getLocale, localeInfo, setLocale, t } from '../i18n';
import { isPhone } from '../lib/phone';
import { IconCheck, IconGlobe } from './icons';

/** The app's own language (menus, buttons, pages). What Noetix writes in is a separate choice. */
export function LanguagePicker({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLUListElement>(null);
  const current = localeInfo(getLocale());
  // The menu is fixed to the window so the sidebar never clips it. On a phone it comes up from the bottom (app.css).
  const toggle = () => {
    const r = root.current?.getBoundingClientRect();
    if (isPhone()) setPlace({});
    else if (r && !open) {
      const rtl = document.documentElement.dir === 'rtl';
      const below = r.top < 360;
      const vertical: CSSProperties = below ? { top: r.bottom + 6 } : { bottom: window.innerHeight - (compact ? r.bottom : r.top - 6) };
      const side: CSSProperties = compact
        ? (rtl ? { right: window.innerWidth - r.left + 8 } : { left: r.right + 8 })
        : (rtl || r.left + 200 > window.innerWidth ? { right: window.innerWidth - r.right } : { left: r.left });
      setPlace({ ...vertical, ...side, minWidth: compact ? 180 : Math.max(180, r.width) });
    }
    setOpen((v) => !v);
  };
  useEffect(() => {
    if (!open) return;
    const { innerWidth } = window;
    // A phone's address bar comes and goes, which changes the height only.
    const close = () => { if (window.innerWidth !== innerWidth) setOpen(false); };
    window.addEventListener('resize', close);
    const away = (e: PointerEvent) => { if ((e.target as Element).closest?.('.sheet-back')) return; if (!root.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { window.removeEventListener('resize', close); document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className={`lang-pick${compact ? ' compact' : ''}${open ? ' open' : ''}`} ref={root}>
      <button type="button" className="lang-btn" onClick={toggle} aria-expanded={open} aria-haspopup="listbox"
        aria-label={t('App language: {name}', { name: current.name })} title={compact ? current.name : undefined}>
        <IconGlobe size={17} /><span className="label" lang={current.lang}>{current.name}</span>
      </button>
      {/* Rendered on the page body: the sidebar's blur would otherwise clip it. */}
      {open && createPortal(
        <>
        <div className="sheet-back lang-back" onClick={() => setOpen(false)} />
        <ul className="lang-menu" ref={menu} style={place} role="listbox" aria-label={t('App language')}>
          {LOCALES.map((l) => (
            <li key={l.code}>
              <button type="button" role="option" aria-selected={l.code === current.code} onClick={() => { setOpen(false); if (l.code !== current.code) setLocale(l.code); }}>
                <span lang={l.lang} dir={l.dir}>{l.name}</span>{l.code === current.code && <IconCheck size={14} />}
              </button>
            </li>
          ))}
        </ul>
        </>,
        document.body,
      )}
    </div>
  );
}
