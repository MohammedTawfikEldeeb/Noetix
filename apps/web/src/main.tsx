import { createRoot } from 'react-dom/client';
import { initAnalytics } from './analytics';
import { initSentry, SentryErrorBoundary } from './sentry';
import { App } from './site';
import './site.css';
// Last on purpose: the site-wide identity overrides the page stylesheets.
import './theme.css';

initSentry();
initAnalytics();

const root = document.getElementById('root');
if (!root) throw new Error('Noetix web root is missing.');
createRoot(root).render(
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
  </SentryErrorBoundary>,
);
