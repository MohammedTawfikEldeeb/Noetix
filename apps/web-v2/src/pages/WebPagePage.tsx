import { t } from '../i18n';
import { useEffect, useState } from 'react';
import { ExtensionSoon, InstallButton } from '../components/InstallButton';
import { Link } from '../lib/router';
import { EXTENSION_LIVE } from '../lib/supabase';
import { LogoMark } from '../components/Logo';
import { IconCheck, IconExternal, IconGlobe } from '../components/icons';
import { listLibrary, type LibraryItem } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useExtensionInstalled } from '../lib/extension';

/** Most sites block other apps from reading them, so web pages are studied in the extension. */
export function WebPagePage() {
  const installed = useExtensionInstalled();
  const { session } = useAuth();
  const [pages, setPages] = useState<LibraryItem[]>([]);
  useEffect(() => {
    if (!session) return;
    listLibrary({ sourceType: 'webpage', limit: 6 }).then((r) => setPages(r.items)).catch(() => undefined);
  }, [session]);

  const step1 = installed ? 'done' : 'on';
  return (
    <main className="main">
      <div className="webpage-wrap">
        <div className="webpage-grid">
          <div style={{ flex: '1 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 26 }}>
            <span className="chip sm" style={{ alignSelf: 'flex-start', pointerEvents: 'none' }}><IconGlobe size={14} style={{ color: 'var(--web)' }} />{t("Web pages")}</span>
            <h1 className="page-title">{t("Study any article, right where you read it")}<span className="dot">.</span></h1>
            {!EXTENSION_LIVE ? (
              <>
                <p className="page-lede">{t('Most sites block other apps from reading them, so web pages are studied in the Noetix browser extension. A new version is on the way.')}</p>
                <div className="soon-card">
                  <ExtensionSoon size="sm" />
                  <p>{t('Until then, study YouTube videos and PDFs here, or paste an article’s text into Slides.')}</p>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <Link to="/youtube" className="btn">{t('Study a YouTube video')}</Link>
                    <Link to="/pdf" className="btn">{t('Study a PDF')}</Link>
                  </div>
                </div>
              </>
            ) : (<>
            <p className="page-lede">{t("Most sites block other apps from reading them, so web pages open in the Noetix extension. Three steps, about a minute.")}</p>
            <ol className="steps">
              <li className={`step ${step1}`}>
                <span className="n">{installed ? <IconCheck size={18} /> : 1}</span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div><b>{installed ? t('Noetix is in your browser') : t('Add Noetix to your browser')}</b>{installed && <p>{t("All set. Go to any article to continue.")}</p>}</div>
                  {!installed && (
                    <InstallButton size="sm" />
                  )}
                </div>
              </li>
              <li className={`step${installed ? ' on' : ''}`}><span className="n">2</span><div><b>{t("Open the page you want to study")}</b><p>{t("An article, docs, a blog post, a Wikipedia page.")}</p></div></li>
              <li className="step"><span className="n">3</span><div><b>{t("Click the Noetix icon")}</b><p>{t("The side panel opens. Everything you make there lands in your library here.")}</p></div></li>
            </ol>
            <span style={{ fontSize: 13, color: 'var(--muted-2)', display: 'flex', alignItems: 'center', gap: 8 }} role="status">
              {installed === null ? t('Checking for the extension…') : installed ? <><IconCheck size={15} style={{ color: 'var(--green-ink)' }} />{t("Extension found.")}</> : <><span className="spinner" style={{ width: 12, height: 12 }} />{t("Extension not detected yet. This page updates when it is.")}</>}
            </span>
            </>)}
            {pages.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span className="recent-title">{t("Your saved pages")}</span>
                {pages.map((p) => (
                  <a key={p.id} className="item-row" href={p.url} target="_blank" rel="noreferrer">
                    <span className="src-badge webpage"><IconGlobe size={17} /></span>
                    <span className="grow"><span className="t">{p.title}</span><span className="s">{hostOf(p.url)}</span></span>
                    <IconExternal size={15} style={{ color: 'var(--muted-2)' }} />
                  </a>
                ))}
              </div>
            )}
          </div>
          <BrowserDemo />
        </div>
      </div>
    </main>
  );
}

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}

function BrowserDemo() {
  return (
    <div className="browser" aria-hidden="true">
      <div className="browser-bar">
        <span className="b-dot" /><span className="b-dot" /><span className="b-dot" />
        <span className="url">example.com/how-memory-works</span>
        <span className="ext-icon" style={{ color: 'var(--ink)' }}><LogoMark size={18} /></span>
      </div>
      <div style={{ flex: 1, padding: '28px 30px', display: 'flex', flexDirection: 'column', gap: 12, position: 'relative' }}>
        <div style={{ fontFamily: 'var(--display)', fontWeight: 800, fontSize: 26, letterSpacing: '-0.03em', color: 'var(--ink-strong)' }}>{t("How memory really works")}</div>
        {[96, 88, 92, 70, 0, 94, 84, 90, 60].map((w, i) => w ? <div key={i} className="bar-line" style={{ width: `${w}%` }} /> : <div key={i} style={{ height: 10 }} />)}
        <div className="b-panel">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--ink)' }}><LogoMark size={18} /><b style={{ fontFamily: 'var(--display)' }}>noetix<span className="dot">.</span></b></div>
          <div className="seg" style={{ padding: 3 }}><button aria-pressed="true" style={{ height: 26, fontSize: 11 }}>{t("Summary")}</button><button style={{ height: 26, fontSize: 11 }}>{t("Notes")}</button></div>
          {[90, 76, 84, 60, 80].map((w, i) => <div key={i} className="bar-line" style={{ width: `${w}%`, background: i === 0 ? 'var(--blue-line)' : undefined }} />)}
        </div>
        <div className="b-cursor"><svg width="22" height="22" viewBox="0 0 24 24"><path d="M5 3l14 8-6 2-2 6z" fill="var(--ink)" stroke="var(--surface)" strokeWidth="1.5" /></svg></div>
      </div>
    </div>
  );
}
