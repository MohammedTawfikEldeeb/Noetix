import { WelcomeOffer } from '../components/Credits';
import { EXTENSION_LIVE } from '../lib/supabase';
import { t } from '../i18n';
import { useEffect, useState, type FormEvent } from 'react';
import { InstallButton } from '../components/InstallButton';
import { FallingSources } from '../components/FallingSources';
import { ToolsMenu } from '../components/ToolsMenu';
import { IconArrowRight, IconGift, IconMoon, IconStar, IconSun, WebMark, YtMark } from '../components/icons';
import { SourcePicker, type SourceKind } from '../components/ui';
import { getBillingMe, listLibrary, youtubeId, type LibraryItem } from '../lib/api';
import { useWelcomeOffer } from '../lib/credits';
import { useAuth } from '../lib/auth';
import { Link, useRouter } from '../lib/router';
import { useTheme } from '../lib/theme';
import { PROFILES } from '../seo/pages';

export function itemPath(item: LibraryItem): string {
  if (item.source_type === 'youtube') return `/youtube/${item.source_id}`;
  if (item.source_type === 'pdf') return `/pdf/${item.source_id}`;
  return '/web';
}

export function SourceBadge({ type }: { type: LibraryItem['source_type'] }) {
  return <span className={`src-badge ${type}`}>{type === 'youtube' ? <YtMark size={18} /> : type === 'pdf' ? 'PDF' : <WebMark size={17} />}</span>;
}

export function HomePage() {
  const { session } = useAuth();
  const { navigate } = useRouter();
  const [, setTheme, dark] = useTheme();
  const [source, setSource] = useState<SourceKind>('youtube');
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const offer = useWelcomeOffer();
  const [planId, setPlanId] = useState<string | null>(null);
  useEffect(() => {
    if (session) getBillingMe().then((m) => setPlanId(m.plan.id)).catch(() => undefined);
  }, [session]);
  const [recent, setRecent] = useState<LibraryItem[]>([]);

  useEffect(() => {
    if (!session) return;
    listLibrary({ limit: 4 }).then((r) => setRecent(r.items)).catch(() => undefined);
  }, [session]);

  const pick = (s: SourceKind) => {
    // Per the flow: YouTube stays here; PDF and web pages have their own pages.
    if (s === 'pdf') navigate('/pdf');
    else if (s === 'web' && EXTENSION_LIVE) navigate('/web');
    else setSource(s);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const id = youtubeId(link);
    if (!id) {
      setError(link.trim() ? t('That doesn’t look like a YouTube link. Try one like youtube.com/watch?v=…') : t('Paste a YouTube link first.'));
      return;
    }
    navigate(`/youtube/${id}`);
  };

  return (
    <main className="main">
      <div className="home">
        <div className="home-dots" />
        <FallingSources />
        <header className="home-top">
          <button className="icon-btn" style={{ width: 40, height: 40, borderRadius: 12 }} onClick={() => setTheme(dark ? 'light' : 'dark')} aria-label={dark ? t('Switch to light mode') : t('Switch to dark mode')}>
            {dark ? <IconSun size={18} /> : <IconMoon size={18} />}
          </button>
        </header>
        <section className="hero">
          {!session && <WelcomeOffer to="/login?next=%2Fyoutube" />}
          <h1>
            {t('Study with')}<br />
            <span className="under">{t('anything')}
              <svg viewBox="0 0 300 20" preserveAspectRatio="none" aria-hidden="true"><path d="M4 14C70 4 170 2 296 10" stroke="#1F5FF3" strokeWidth="6" fill="none" strokeLinecap="round" /></svg>
            </span><span className="dot">.</span>
          </h1>
          <p>{EXTENSION_LIVE ? t('YouTube videos, PDFs and web pages. Summaries, notes, quizzes, flashcards and slides in one place.') : t('YouTube videos and PDFs. Summaries, notes, quizzes, flashcards and slides in one place.')}</p>

          <form className="omnibox" onSubmit={submit}>
            <SourcePicker value={source} onChange={pick} />
            <label htmlFor="home-link" className="sr-only">{t("YouTube link")}</label>
            <input id="home-link" type="text" inputMode="url" autoComplete="off" placeholder={t("Paste a YouTube link…")} value={link} onChange={(e) => { setLink(e.target.value); setError(''); }} />
            <button className="go-btn" type="submit" aria-label={t("Start studying")}><IconArrowRight size={20} /></button>
          </form>
          {error && <div className="alert" role="alert" style={{ marginTop: 12, position: 'relative' }}>{error}</div>}

          <div className="hero-actions">
            <InstallButton />
            {session ? (
              <>
                <Link to="/library" className="btn pill hero-2">{t("Open my library")}<IconArrowRight size={17} /></Link>
                {planId !== 'ultimate' && <Link to="/pricing" className="btn pill hero-cta"><IconStar size={17} />{planId && planId !== 'free' && planId !== 'trial' ? t('Plans & credits') : t('Upgrade')}</Link>}
              </>
            ) : (
              <Link to="/login?next=%2Fyoutube" className="btn pill hero-cta"><IconGift size={17} />{offer ? t('Start free · {n} credits', { n: offer.credits }) : t('Start free')}<IconArrowRight size={17} /></Link>
            )}
          </div>

          <ToolsMenu />

          {recent.length > 0 ? (
            <div className="recent">
              <span className="recent-title">{t("Pick up where you left off")}</span>
              <div className="recent-list">
                {recent.map((item) => (
                  <Link key={item.id} to={itemPath(item)} className="item-row">
                    <SourceBadge type={item.source_type} />
                    <span className="grow"><span className="t">{item.title}</span><span className="s">{item.source_type === 'youtube' ? t('Video') : item.source_type === 'pdf' ? 'PDF' : t('Web page')}</span></span>
                  </Link>
                ))}
              </div>
            </div>
          ) : (
            <div className="hero-feats">
              <span>{t("Summaries")}</span><span>{t('Notes & highlights')}</span><span>{t("Quizzes")}</span><span>{t("Flashcards")}</span><span>{t("Slides")}</span><span>{t("10 languages")}</span>
            </div>
          )}
        </section>
        {/* The address in plain text: search engines read it to tie the name to this site. */}
        <footer className="home-foot" dir="ltr">
          <span>© {new Date().getFullYear()} Noetix · noetixhub.com</span>
          {PROFILES.map((p) => <a key={p.name} href={p.url} target="_blank" rel="noreferrer">{p.name}</a>)}
        </footer>
      </div>
    </main>
  );
}
