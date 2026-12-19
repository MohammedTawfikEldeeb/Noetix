// Store screenshots, drawn with the real study panel and slide renderer (not mock-ups).
// /shots.html?panel=summary|quiz|cards&theme=light|dark&lang=en|ar  → one live panel with demo data
// /shots.html?shot=1..5 (or promo=small|marquee)                    → a finished store image
import '@fontsource-variable/inter';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/jetbrains-mono';
import '../styles/app.css';
import './shots.css';
import { createRoot } from 'react-dom/client';
import { installMockApi } from './mock';
import { initLocale } from '../i18n';

const params = new URLSearchParams(location.search);
const panel = params.get('panel');
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.theme = theme;
localStorage.setItem('noetix.v2.theme', theme);
installMockApi();

void (async () => {
  // The app reads its language from here (setLocale would reload the page).
  localStorage.setItem('noetix.v2.locale', params.get('lang') === 'ar' ? 'ar' : 'en');
  await initLocale();
  const root = createRoot(document.getElementById('root')!);
  const app = params.get('app');
  if (app) {
    // Show the real site at this path (the page keeps working as an app from there).
    const step = params.get('step');
    const guest = params.get('guest') === '1' ? '&guest=1' : '';
    history.replaceState(null, '', step ? `${app}?step=${step}&theme=${theme}${guest}` : `${app}?theme=${theme}${guest}`);
    const { AppShot } = await import('./AppShot');
    root.render(<AppShot />);
  } else if (panel) {
    const { PanelShot } = await import('./PanelShot');
    root.render(<PanelShot kind={panel} />);
  } else {
    const { Composition } = await import('./Composition');
    root.render(<Composition shot={params.get('shot') ?? '1'} promo={params.get('promo')} />);
  }
})();
