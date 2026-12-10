// A fake Noetix API for the screenshot pages: the real components fetch, this answers.
// plans.json is a copy of the live /plans answer, so prices stay true (refresh it with curl).
import { setTokenGetter } from '../lib/api';
import PLANS from './plans.json';
import cellPdf from './cell-biology.pdf?url';
import { CARDS, DETAIL, FLASH_SET, LIBRARY, MAIN_TITLE, PDF_DETAIL, QUIZ, SAVED_DECK, TRANSCRIPT } from './data';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const sse = (events: unknown[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });

const CREDITS = {
  balance: 1240, extra: 0, welcome: null,
  plan: { limit: 1500, used: 260, remaining: 1240, resets_at: new Date(Date.now() + 19 * 86400000).toISOString() },
  actions: { summary: 1, chat: 1, note_draft: 1, quiz: 2, flashcards: 2, slides: 3, ocr_page: 1 },
  packs: [{ id: 'credits_300', credits: 300, price_usd: 3 }, { id: 'credits_1000', credits: 1000, price_usd: 9 }, { id: 'credits_2500', credits: 2500, price_usd: 22 }],
};

const fetchOriginal = window.fetch.bind(window);

export function installMockApi() {
  setTokenGetter(async () => 'demo-token');
  const lang = new URLSearchParams(location.search).get('lang') === 'ar' ? 'ar' : 'en';
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
    if (!url.pathname.includes('/api/v1')) return fetchOriginal(input, init);
    const path = url.pathname.replace(/^.*\/api\/v1/, '');
    if (path === '/plans') return json(PLANS);
    if (path === '/models') {
      return json({
        plan: { id: 'pro', name: 'Pro' }, default: 'gpt-oss-120b',
        models: [{ id: 'gpt-oss-120b', display_name: 'GPT-OSS 120B', provider: 'OpenAI', description: null, tier: 'basic', speed: 'fast', is_default: true, locked: false, required_plan: null, credits: 1 }],
      });
    }
    if (path === '/auth/preferences') return json({ language: lang, video_summary_type: 'detailed', default_tab: 'summary' });
    if (path === '/auth/me') return json({ id: 'demo-user', email: 'sara@example.com', name: 'Sara Hassan' });
    if (path === '/billing/me') {
      return json({ plan: { id: 'pro', name: 'Pro', price_usd_monthly: 15 }, subscription: null, status: 'active', cancel_at_period_end: false, can_cancel: false, period_start: new Date().toISOString(), period_end: new Date(Date.now() + 19 * 86400000).toISOString() });
    }
    if (path === '/billing/entitlements') return json({ plan: { id: 'pro', name: 'Pro' }, quotas: [], credits: CREDITS });
    if (path.startsWith('/billing/credits/history')) return json({ items: [], has_more: false });
    if (path.startsWith('/integrations/notion')) return json({ connected: false });
    if (path.startsWith('/content/library')) {
      const type = url.searchParams.get('source_type');
      const items = LIBRARY.filter((i) => !type || i.source_type === type).filter((i) => url.searchParams.get('has_slides') !== 'true' || (i.decks_count ?? 0) > 0);
      return json({ items, total: items.length, has_more: false });
    }
    if (path.startsWith('/transcripts/youtube/')) {
      return sse([{ type: 'chunk', segments: TRANSCRIPT }, { type: 'result', data: { title: MAIN_TITLE, language: 'en', segments: TRANSCRIPT, content_id: 'demo' } }]);
    }
    if (path.startsWith('/content/youtube/')) return json(DETAIL);
    if (path.endsWith('/download-url')) return json({ download_url: new URL(cellPdf, location.origin).href });
    if (path.startsWith('/content/pdf/')) return json(PDF_DETAIL);
    if (path.startsWith('/quizzes')) return json(path === '/quizzes' ? { items: [QUIZ] } : QUIZ);
    if (path.startsWith('/flashcards')) {
      if (path.endsWith('/review')) {
        const id = path.split('/cards/')[1]?.split('/')[0];
        return json(CARDS.find((c) => c.id === id) ?? CARDS[0]);
      }
      if (path.startsWith('/flashcards/review')) return json({ items: CARDS });
      return json(path === '/flashcards' ? { items: [FLASH_SET] } : FLASH_SET);
    }
    if (path.startsWith('/study-jobs')) return json({ items: [] });
    if (path === '/decks' || path.startsWith('/decks?')) return json({ items: [SAVED_DECK] });
    if (path.startsWith('/decks/')) return json(SAVED_DECK);
    if (path.startsWith('/chat')) return json({ items: [], messages: [] });
    return json({});
  };
}
