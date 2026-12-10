import { useEffect, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { BraveIcon, ChromeIcon, EdgeIcon, FirefoxIcon, edgeUrl, firefoxUrl, storeUrl } from '../shared';
import { useDismiss } from '../NavMenus';
import { trackEvent } from '../analytics';
import { t } from '../i18n';

type BrowserId = 'chrome' | 'edge' | 'firefox' | 'brave';

const BROWSERS: { id: BrowserId; name: string; icon: (size: number) => ReactNode; url?: string }[] = [
  { id: 'chrome', name: 'Chrome', icon: (n) => <ChromeIcon size={n}/>, url: storeUrl },
  { id: 'edge', name: 'Edge', icon: (n) => <EdgeIcon size={n}/>, url: edgeUrl },
  { id: 'firefox', name: 'Firefox', icon: (n) => <FirefoxIcon size={n}/>, url: firefoxUrl },
  // Brave installs from the Chrome Web Store.
  { id: 'brave', name: 'Brave', icon: (n) => <BraveIcon size={n}/>, url: storeUrl },
];

function detect(): BrowserId {
  const ua = navigator.userAgent;
  if ((navigator as Navigator & { brave?: unknown }).brave) return 'brave';
  if (/Edg\//.test(ua)) return 'edge';
  if (/Firefox\//.test(ua)) return 'firefox';
  return 'chrome';
}

/** One install button that knows your browser, with a menu for the others. */
export function InstallButton({ location = 'home' }: { location?: string }) {
  const [yours, setYours] = useState<BrowserId>('chrome');
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  useEffect(() => setYours(detect()), []);

  const mine = BROWSERS.find((b) => b.id === yours)!;
  // A browser whose store link isn't set yet still installs from the Chrome Web Store (Edge and Brave can).
  const primaryUrl = mine.url || storeUrl;
  const track = (id: string) => trackEvent('cta_install_clicked', { location: `${location}_${id}` });

  return <div className="ib" ref={ref}>
    <a className="ib-main" href={primaryUrl} target="_blank" rel="noopener noreferrer" onClick={() => track(yours)}>
      <span className="ib-stack" aria-hidden="true">{[BROWSERS[0], BROWSERS[1], BROWSERS[3], BROWSERS[2]].map((b) => <i key={b.id}>{b.icon(18)}</i>)}</span>
      <span className="ib-text"><small>{t('Browser extension')}</small><b>{t('Add to {browser}', { browser: mine.name })}</b></span>
    </a>
    <button type="button" className="ib-more" aria-expanded={open} aria-haspopup="true" aria-label={t('Other browsers')} onClick={() => setOpen((v) => !v)}><ChevronDown size={18}/></button>
    {open && <div className="ib-menu" role="menu">
      {BROWSERS.map((b) => b.url
        ? <a key={b.id} role="menuitem" href={b.url} target="_blank" rel="noopener noreferrer" onClick={() => { track(b.id); setOpen(false); }}>{b.icon(22)}<span>{b.name}</span>{b.id === yours && <em>{t('yours')}</em>}</a>
        : <span key={b.id} role="menuitem" aria-disabled="true" className="off">{b.icon(22)}<span>{b.name}</span><em>{t('Soon')}</em></span>)}
    </div>}
  </div>;
}
