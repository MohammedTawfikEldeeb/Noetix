import { t } from '../i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CHROME_STORE_URL, EDGE_STORE_URL, EXTENSION_LIVE, FIREFOX_STORE_URL } from '../lib/supabase';
import { BraveIcon, ChromeIcon, EdgeIcon, FirefoxIcon } from './BrowserIcons';
import { IconChevronDown } from './icons';

type BrowserId = 'chrome' | 'edge' | 'firefox' | 'brave';

const BROWSERS: { id: BrowserId; name: string; icon: (size: number) => ReactNode; url: string }[] = [
  { id: 'chrome', name: 'Chrome', icon: (n) => <ChromeIcon size={n} />, url: CHROME_STORE_URL },
  { id: 'edge', name: 'Edge', icon: (n) => <EdgeIcon size={n} />, url: EDGE_STORE_URL },
  // Brave installs from the Chrome Web Store.
  { id: 'brave', name: 'Brave', icon: (n) => <BraveIcon size={n} />, url: CHROME_STORE_URL },
  { id: 'firefox', name: 'Firefox', icon: (n) => <FirefoxIcon size={n} />, url: FIREFOX_STORE_URL },
];

export function detectBrowser(): BrowserId {
  const ua = navigator.userAgent;
  if ((navigator as Navigator & { brave?: unknown }).brave) return 'brave';
  if (/Edg\//.test(ua)) return 'edge';
  if (/Firefox\//.test(ua)) return 'firefox';
  return 'chrome';
}

/** The store link for this browser; Edge without its own link installs from the Chrome Web Store. */
export function storeUrlForThisBrowser(): string {
  const mine = BROWSERS.find((b) => b.id === detectBrowser())!;
  return mine.url || CHROME_STORE_URL;
}
export const browserName = () => BROWSERS.find((b) => b.id === detectBrowser())!.name;

/** One install button that knows your browser, with a menu for the others (the first site's design). */
export function InstallButton({ size = 'md' }: { size?: 'md' | 'sm' }) {
  if (!EXTENSION_LIVE) return <ExtensionSoon size={size} />;
  return <InstallMenu size={size} />;
}

/** Shown instead of the install button while the new extension is being built. */
export function ExtensionSoon({ size = 'md' }: { size?: 'md' | 'sm' }) {
  return (
    <div className={`ib ${size} ib-soon`} aria-disabled="true">
      <span className="ib-main">
        <span className="ib-stack" aria-hidden="true">{BROWSERS.map((b) => <i key={b.id}>{b.icon(size === 'sm' ? 14 : 18)}</i>)}</span>
        <span className="ib-text"><small>{t("Browser extension")}</small><b>{t('Coming soon')}</b></span>
      </span>
    </div>
  );
}

function InstallMenu({ size }: { size: 'md' | 'sm' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const yours = detectBrowser();
  const mine = BROWSERS.find((b) => b.id === yours)!;

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', esc); };
  }, [open]);

  return (
    <div className={`ib ${size}`} ref={ref}>
      <a className="ib-main" href={mine.url || CHROME_STORE_URL} target="_blank" rel="noopener noreferrer">
        <span className="ib-stack" aria-hidden="true">{BROWSERS.map((b) => <i key={b.id}>{b.icon(size === 'sm' ? 14 : 18)}</i>)}</span>
        <span className="ib-text"><small>{t("Browser extension")}</small><b>{t('Add to {browser}', { browser: mine.name })}</b></span>
      </a>
      <button type="button" className="ib-more" aria-expanded={open} aria-haspopup="true" aria-label={t("Other browsers")} onClick={() => setOpen((v) => !v)}><IconChevronDown size={18} /></button>
      {open && (
        <div className="ib-menu" role="menu">
          {BROWSERS.map((b) => b.url
            ? <a key={b.id} role="menuitem" href={b.url} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>{b.icon(22)}<span>{b.name}</span>{b.id === yours && <em>yours</em>}</a>
            : <span key={b.id} role="menuitem" aria-disabled="true" className="off">{b.icon(22)}<span>{b.name}</span><em>{t("Soon")}</em></span>)}
        </div>
      )}
    </div>
  );
}
