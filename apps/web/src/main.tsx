import { createRoot } from 'react-dom/client';
import { initAnalytics } from './analytics';
import { App } from './site';
import './site.css';
// Last on purpose: the site-wide identity overrides the page stylesheets.
import './theme.css';

initAnalytics();

const root = document.getElementById('root');
if (!root) throw new Error('Noetix web root is missing.');
createRoot(root).render(<App />);
