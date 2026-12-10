// The real site (App) signed in as a demo student, served by the fake API in mock.ts.
import type { Session } from '@supabase/supabase-js';
import { App } from '../App';
import { AuthCtx } from '../lib/auth';
import { setTokenGetter } from '../lib/api';
import { RouterProvider } from '../lib/router';

// lib/auth points the API at the Supabase session; point it back at the demo token.
setTokenGetter(async () => 'demo');

const session = {
  access_token: 'demo', refresh_token: 'demo', expires_in: 3600, token_type: 'bearer',
  user: { id: 'demo-user', email: 'sara@example.com', app_metadata: {}, aud: 'authenticated', created_at: '2026-11-01T00:00:00Z', user_metadata: { full_name: 'Sara Hassan' } },
} as unknown as Session;





const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const click = (selector: string, index = 0) => document.querySelectorAll<HTMLElement>(selector)[index]?.click();
const clickText = (selector: string, text: string) => [...document.querySelectorAll<HTMLElement>(selector)].find((e) => e.textContent?.trim() === text)?.click();

/** ?step=quiz|cards: click through the real page to a moment worth showing. */
async function stage(step: string | null) {
  await wait(1200);
  if (step === 'quiz') {
    clickText('[role=tab]', 'Quiz');
    await wait(500);
    click('.study-row-main');
    await wait(400);
    for (const answer of [1, 2]) { click('.quiz-option', answer); await wait(200); click('.quiz-take .btn.primary'); await wait(250); }
    click('.quiz-option', 0);
  }
  if (step === 'cards') {
    clickText('[role=tab]', 'Cards');
    await wait(500);
    click('.study-row-main');
    await wait(700);
    for (const rating of ['good', 'easy', 'good']) { click('.fc-flip'); await wait(450); click(`.fc-rate.${rating}`); await wait(900); }
  }
  await wait(1000);
  document.body.dataset.ready = '1';
}
void stage(new URLSearchParams(location.search).get('step'));

/** ?guest=1: the site as a visitor sees it, signed out. */
const guest = new URLSearchParams(location.search).get('guest') === '1';

export function AppShot() {
  return (
    <RouterProvider>
      <AuthCtx.Provider value={{ session: guest ? null : session, ready: true }}>
        <App />
      </AuthCtx.Provider>
    </RouterProvider>
  );
}
