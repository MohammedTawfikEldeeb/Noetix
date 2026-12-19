import { getLocale, t } from './i18n';
import { ContactPage, PrivacyPage, RefundPage, TermsPage } from './pages/LegalPages';
import { useEffect, type ReactNode } from 'react';
import { Sidebar } from './components/Sidebar';
import { Toaster } from './components/ui';
import { useAuth } from './lib/auth';
import { useExtensionSync } from './lib/extension';
import { match, useRouter } from './lib/router';
import { AppsPage } from './pages/AppsPage';
import { BoardPage } from './pages/BoardPage';
import { FlashcardsPage } from './pages/FlashcardsPage';
import { HomePage } from './pages/HomePage';
import { LibraryPage } from './pages/LibraryPage';
import { LoginPage } from './pages/LoginPage';
import { PdfPage } from './pages/PdfPage';
import { PreferencesPage } from './pages/PreferencesPage';
import { PricingPage } from './pages/PricingPage';
import { QuizzesPage } from './pages/QuizzesPage';
import { SlidesPage } from './pages/SlidesPage';
import { ThemesPage } from './pages/ThemesPage';
import { WebPagePage } from './pages/WebPagePage';
import { YouTubePage } from './pages/YouTubePage';
import { SITE, seoFor } from './seo/pages';

const TITLES: [RegExp, string][] = [
  [/^\/youtube/, 'YouTube'], [/^\/pdf/, 'PDF'], [/^\/web/, t('Web pages')], [/^\/board/, t('Whiteboard')], [/^\/slides/, t('Slides')],
  [/^\/flashcards/, t('Flashcards')], [/^\/quizzes/, t('Quizzes')], [/^\/apps/, t('Apps')],
  [/^\/library/, t('Library')], [/^\/pricing/, t('Pricing')], [/^\/preferences/, t('Preferences')], [/^\/login/, t('Sign in')],
];

function setMeta(selector: string, attr: string, value: string) {
  document.head.querySelector(selector)?.setAttribute(attr, value);
}

/** Pages that need an account show sign-in in their place, then come back. */
function Gate({ children }: { children: ReactNode }) {
  const { session, ready } = useAuth();
  const { path, search } = useRouter();
  if (!ready) return <div className="main" aria-busy="true" />;
  if (!session) return <LoginPage next={`${path}${search.toString() ? `?${search}` : ''}`} embedded about={seoFor(path)?.sections && getLocale() === 'en' ? <ToolAbout path={path} /> : undefined} />;
  return <>{children}</>;
}

/** Under sign-in on a tool's page: what the tool does, so visitors (and search engines) see more than a button. */
function ToolAbout({ path }: { path: string }) {
  const seo = seoFor(path);
  // The text is written in English for search; other languages keep the plain sign-in card.
  if (!seo?.sections || getLocale() !== 'en') return null;
  return (
    <section className="tool-about">
      <h1>{seo.h1}</h1>
      {seo.intro && <p>{seo.intro}</p>}
      {seo.sections.map((s) => (
        <div key={s.heading}>
          <h2>{s.heading}</h2>
          <ul>{s.points.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
      ))}
    </section>
  );
}

export function App() {
  const { path } = useRouter();
  const { session } = useAuth();
  useExtensionSync(session, path !== '/login');
  useEffect(() => {
    // Public pages keep the title, description and canonical their own HTML file was built with.
    const seo = seoFor(path);
    const hit = TITLES.find(([re]) => re.test(path));
    document.title = seo ? seo.title : hit ? `${hit[1]} · Noetix` : t('Noetix — Study with anything');
    setMeta('meta[name="description"]', 'content', seo?.description ?? seoFor('/')!.description);
    setMeta('link[rel="canonical"]', 'href', `${SITE}${seo ? seo.path : path}`);
  }, [path]);

  if (path === '/login') return <LoginPage />;

  let page: ReactNode;
  let m: Record<string, string> | null;
  if (path === '/' || path === '') page = <HomePage />;
  else if (path === '/pricing') page = <PricingPage />;
  else if (path === '/web') page = <WebPagePage />;
  else if (path === '/terms') page = <TermsPage />;
  else if (path === '/privacy') page = <PrivacyPage />;
  else if (path === '/refund') page = <RefundPage />;
  else if (path === '/contact') page = <ContactPage />;
  else if (path === '/library') page = <Gate><LibraryPage /></Gate>;
  else if (path === '/youtube') page = <Gate><YouTubePage /></Gate>;
  else if ((m = match('/youtube/:videoId', path))) page = <Gate><YouTubePage key={m.videoId} videoId={m.videoId} /></Gate>;
  else if (path === '/pdf') page = <Gate><PdfPage /></Gate>;
  else if ((m = match('/pdf/:pdfId', path))) page = <Gate><PdfPage key={m.pdfId} pdfId={m.pdfId} /></Gate>;
  else if (path === '/slides') page = <Gate><SlidesPage /></Gate>;
  else if (path === '/board') page = <Gate><BoardPage /></Gate>;
  else if ((m = match('/slides/:deckId', path))) page = <Gate><ThemesPage key={m.deckId} deckId={m.deckId} /></Gate>;
  else if (path === '/flashcards') page = <Gate><FlashcardsPage /></Gate>;
  else if (path === '/quizzes') page = <Gate><QuizzesPage /></Gate>;
  else if (path === '/apps') page = <Gate><AppsPage /></Gate>;
  else if (path === '/preferences') page = <Gate><PreferencesPage /></Gate>;
  // Whop sends buyers back here after paying (backend routes/payments.py).
  else if (path === '/account/billing' || path === '/account/preferences') page = <Gate><PreferencesPage /></Gate>;
  else page = <NotFound />;

  return (
    <div className="app">
      <Sidebar />
      {page}
      <Toaster />
    </div>
  );
}

function NotFound() {
  const { navigate } = useRouter();
  return (
    <main className="main glow-tr">
      <div className="empty" style={{ minHeight: '80vh' }}>
        <h3>{t("This page doesn’t exist")}</h3>
        <p>{t("The link may be old. Start from home instead.")}</p>
        <button className="btn primary" onClick={() => navigate('/')}>{t("Go home")}</button>
      </div>
    </main>
  );
}
