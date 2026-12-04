import { createRoot, hydrateRoot } from 'react-dom/client';
import { initAnalytics } from './analytics';
import { loadDictionary, localeInfo, setLocale, splitLocale } from './i18n';
import { initSentry, SentryErrorBoundary } from './sentry';
import { App } from './site';
import './site.css';
// Last on purpose: the site-wide identity overrides the page stylesheets.
import './theme.css';

initSentry();
initAnalytics();

// Before the first render, so the page hydrates in the language it was built in.
const { locale } = splitLocale(window.location.pathname);
setLocale(locale);
document.documentElement.lang = localeInfo(locale).lang;
document.documentElement.dir = localeInfo(locale).dir;

const root = document.getElementById('root');
if (!root) throw new Error('Noetix web root is missing.');
const app = (
  <SentryErrorBoundary
    fallback={
      <main className="auth-loading-screen" role="alert">
        <span>Something went wrong. Please reload the page.</span>
        <button type="button" className="button button-primary" onClick={() => window.location.reload()}>
          Reload
        </button>
      </main>
    }
  >
    <App />
  </SentryErrorBoundary>
);

// A tab left open across a deploy asks for files that no longer exist. Reload once to get the new ones.
const RELOAD_KEY = 'noetix.reloaded-for-update';
window.addEventListener('vite:preloadError', (event) => {
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOAD_KEY) ?? 0) < 60_000) return;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch { return; }
  event.preventDefault();
  window.location.reload();
});

// Public pages arrive prerendered; private pages and the dev server start empty.
// The words come first; a prerendered page stays readable while they load.
void loadDictionary(locale).catch(() => undefined).then(() => {
  if (root.firstElementChild) hydrateRoot(root, app);
  else createRoot(root).render(app);
});
