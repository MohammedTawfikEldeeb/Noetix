import { useEffect, useState } from 'react';
import { ApiError, getModels, selectedModel, type ModelCatalog, callApi } from './api';

/**
 * One credits balance pays for every AI action. The server is the source of truth; this keeps a
 * copy for the whole page so the sidebar, the buttons and Preferences agree, refreshed after
 * every AI action.
 */

export type CreditAction = 'summary' | 'chat' | 'note_draft' | 'quiz' | 'flashcards' | 'slides' | 'whiteboard' | 'ocr_page';
export interface CreditPack { id: string; credits: number; price_usd: number }
export interface Credits {
  balance: number;
  plan: { limit: number | null; used: number; remaining: number | null; resets_at: string | null };
  extra: number;
  welcome: { remaining: number; expires_at: string | null } | null;
  actions: Record<string, number>;
  packs: CreditPack[];
}
export interface CreditEvent { id: string; created_at: string; kind: 'spend' | 'welcome' | 'purchase' | 'gift' | 'refund'; amount: number; route: string | null; model: string | null }

/** What an action costs on a x1 model when the server has not answered yet (matches credits.py). */
export const ACTION_CREDITS: Record<CreditAction, number> = { summary: 1, chat: 1, note_draft: 1, quiz: 2, flashcards: 2, slides: 3, whiteboard: 50, ocr_page: 1 };
/** Each block of this many input tokens is charged again (registry.INPUT_TOKENS_PER_ACTION). */
const TOKENS_PER_BLOCK = 30_000;

let current: Credits | null = null;
let loading: Promise<Credits | null> | null = null;
const listeners = new Set<(c: Credits | null) => void>();
const publish = () => listeners.forEach((l) => l(current));

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function read(raw: Record<string, unknown>, keep: Credits | null): Credits {
  const plan = (raw.plan ?? {}) as Record<string, unknown>;
  const welcome = raw.welcome as Record<string, unknown> | null | undefined;
  return {
    balance: num(raw.balance),
    plan: { limit: numOrNull(plan.limit), used: num(plan.used), remaining: numOrNull(plan.remaining), resets_at: typeof plan.resets_at === 'string' ? plan.resets_at : null },
    extra: num(raw.extra),
    welcome: welcome && num(welcome.remaining) > 0 ? { remaining: num(welcome.remaining), expires_at: typeof welcome.expires_at === 'string' ? welcome.expires_at : null } : null,
    actions: raw.actions && typeof raw.actions === 'object' ? (raw.actions as Record<string, number>) : keep?.actions ?? { ...ACTION_CREDITS },
    packs: Array.isArray(raw.packs) ? (raw.packs as CreditPack[]) : keep?.packs ?? [],
  };
}

/** Reload the balance from the server. Safe to call often: calls in flight are shared. */
export function refreshCredits(): Promise<Credits | null> {
  loading ??= callApi<{ credits?: Record<string, unknown> }>('/billing/entitlements', {}, 'Could not load your credits')
    .then((body) => {
      current = body.credits ? read(body.credits, current) : null;
      publish();
      return current;
    })
    .catch(() => current)
    .finally(() => { loading = null; });
  return loading;
}

/** An AI response carries the balance left after it; take it without another request. */
export function takeUsage(usage: unknown) {
  const credits = usage && typeof usage === 'object' ? (usage as Record<string, unknown>).credits : null;
  if (!credits || typeof credits !== 'object') return;
  current = read(credits as Record<string, unknown>, current);
  publish();
}

/** Forget the balance (signed out). */
export function clearCredits() {
  current = null;
  publish();
}

export function useCredits(): Credits | null {
  const [value, setValue] = useState(current);
  useEffect(() => {
    listeners.add(setValue);
    if (!current) void refreshCredits();
    return () => { listeners.delete(setValue); };
  }, []);
  return value;
}

/* ------------------------------------------------------------------ models */

/** One catalog for the whole session: the model list only changes with the plan. */
let catalogCache: Promise<ModelCatalog> | null = null;
export const loadCatalog = () => (catalogCache ??= getModels().catch((e) => { catalogCache = null; throw e; }));
export const forgetCatalog = () => { catalogCache = null; };

function useSelectedModelId(): string {
  const [model, setModel] = useState(selectedModel);
  useEffect(() => {
    const on = () => setModel(selectedModel());
    window.addEventListener('noetix-model', on);
    return () => window.removeEventListener('noetix-model', on);
  }, []);
  return model;
}

/** The credits multiplier of the model the next action will use (1 until the catalog loads). */
export function useMultiplier(): number {
  const id = useSelectedModelId();
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  useEffect(() => { loadCatalog().then(setCatalog).catch(() => undefined); }, []);
  if (!catalog) return 1;
  const model = catalog.models.find((m) => m.id === id && !m.locked) ?? catalog.models.find((m) => m.id === catalog.default) ?? catalog.models.find((m) => m.is_default);
  return Math.max(1, model?.credits ?? 1);
}

/* ------------------------------------------------------------------ cost of an action */

/** Blocks of input a source of `chars` characters will be charged for (about 4 characters a token). */
export function blocksFor(chars: number | undefined): number {
  if (!chars || chars <= 0) return 1;
  return Math.max(1, Math.ceil(chars / 4 / TOKENS_PER_BLOCK));
}

export interface ActionCost { cost: number; approx: boolean; enough: boolean; balance: number | null }

/** What the next `action` will cost with the chosen model, before the user clicks. */
/** These always run on the fixed standard models (backend study_common.PINNED_MODELS), so the
 * model picker does not change their price. */
export const FIXED_MODEL_ACTIONS = new Set<CreditAction>(['quiz', 'flashcards', 'slides', 'whiteboard']);

export function useActionCost(action: CreditAction, sourceChars?: number): ActionCost {
  const credits = useCredits();
  const chosen = useMultiplier();
  const multiplier = FIXED_MODEL_ACTIONS.has(action) ? 1 : chosen;
  const base = credits?.actions[action] ?? ACTION_CREDITS[action];
  const blocks = blocksFor(sourceChars);
  const cost = base * multiplier * blocks;
  return { cost, approx: blocks > 1, enough: !credits || credits.balance >= cost, balance: credits?.balance ?? null };
}

/* ------------------------------------------------------------------ history and buying */

export async function creditHistory(before?: string): Promise<{ items: CreditEvent[]; hasMore: boolean }> {
  const query = new URLSearchParams({ limit: '20', ...(before ? { before } : {}) });
  const body = await callApi<{ items?: CreditEvent[]; has_more?: boolean }>(`/billing/credits/history?${query}`, {}, 'Could not load your credit history');
  return { items: body.items ?? [], hasMore: Boolean(body.has_more) };
}

export async function buyCredits(packId: string): Promise<string> {
  const body = await callApi<{ checkout_url?: string }>('/billing/credits/checkout', { method: 'POST', body: JSON.stringify({ pack_id: packId }) }, 'Could not open checkout');
  if (!body.checkout_url) throw new ApiError('Checkout is not available right now.', 0);
  return body.checkout_url;
}

// Every AI action announces itself (lib/api): take the balance it carried, or ask again.
let pending: number | undefined;
window.addEventListener('noetix-credits', (event) => {
  const usage = (event as CustomEvent).detail;
  if (usage && typeof usage === 'object' && (usage as Record<string, unknown>).credits) {
    takeUsage(usage);
    return;
  }
  window.clearTimeout(pending);
  pending = window.setTimeout(() => void refreshCredits(), 300);
});

/** Roughly how much text an item sends to the model: a video's transcript, or a PDF's pages. */
export function itemChars(item: { transcript?: { segments: { text: string }[] } | null; page_count?: number } | null | undefined): number | undefined {
  if (!item) return undefined;
  if (item.transcript?.segments.length) return item.transcript.segments.reduce((n, s) => n + s.text.length + 1, 0);
  if (item.page_count) return item.page_count * 2_500;
  return undefined;
}

/** The sign-up gift on offer (public, from /plans), for the home and sign-in pages. */
let offerCache: Promise<{ credits: number; days: number }> | null = null;
export function useWelcomeOffer(): { credits: number; days: number } | null {
  const [offer, setOffer] = useState<{ credits: number; days: number } | null>(null);
  useEffect(() => {
    offerCache ??= import('./api').then((api) => api.getPricing())
      .then((p) => ({ credits: p.credits?.welcome ?? 0, days: p.credits?.welcome_days ?? 0 }))
      .catch(() => { offerCache = null; return { credits: 0, days: 0 }; });
    let live = true;
    offerCache.then((o) => { if (live && o.credits > 0) setOffer(o); });
    return () => { live = false; };
  }, []);
  return offer;
}
