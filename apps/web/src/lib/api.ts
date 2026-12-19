import { t } from '../i18n';
import { normalizeDeck, normalizeSlide, type Deck, type DeckLength, type Slide, type ThemeId } from '@noetix/slides';
import { readBoardMeta, readBoardStep, type BoardMeta, type BoardStep, type BoardStyle } from '../board/types';
import { apiBase, supabase } from './supabase';

/* ------------------------------------------------------------------ errors */

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly requiredPlanName?: string,
    /** For not_enough_credits: what the action needs and what is left. */
    readonly credits?: { amount: number; balance: number },
  ) {
    // Our own messages, and the server's fixed ones, show in the app's language when we have them.
    super(t(message));
    this.name = 'ApiError';
  }
  get isBilling(): boolean {
    return this.code === 'plan_limit_reached' || this.code === 'feature_not_in_plan' || this.code === 'model_not_in_plan' || this.code === 'not_enough_credits';
  }
}

function errorFrom(status: number, body: unknown, fallback: string): ApiError {
  const b = (body && typeof body === 'object' ? body : {}) as { detail?: unknown; error?: Record<string, unknown> };
  const err = b.error ?? (b as Record<string, unknown>);
  const detail = typeof b.detail === 'string' ? b.detail : Array.isArray(b.detail) ? 'Some of what was sent is not valid.' : '';
  const message = typeof err.message === 'string' ? err.message : '';
  return new ApiError(
    detail || message || fallback,
    status,
    typeof err.code === 'string' ? err.code : undefined,
    typeof err.required_plan_name === 'string' ? err.required_plan_name : undefined,
    err.code === 'not_enough_credits' ? { amount: num(err.amount), balance: num(err.balance) } : undefined,
  );
}

/** An AI action ended (or was refused): the credits balance changed. `usage` is what the server
 * sent back with it, when it did. lib/credits listens. */
function creditsChanged(usage?: unknown) {
  window.dispatchEvent(new CustomEvent('noetix-credits', { detail: usage ?? null }));
}

async function parseError(response: Response, fallback: string): Promise<ApiError> {
  const body = await response.json().catch(() => null);
  if (response.status === 401) return new ApiError('Your session ended. Please sign in again.', 401, 'unauthorized');
  return errorFrom(response.status, body, fallback);
}

/* ------------------------------------------------------------------ transport */

/** Reads the signed-in person's token straight from Supabase, so no call ever depends on another
 * module having registered first (a hot reload in development used to leave this empty). */
let tokenGetter: () => Promise<string | null> = async () => (await supabase.auth.getSession()).data.session?.access_token ?? null;
/** The auth provider registers how to read the current access token. */
export function setTokenGetter(getter: () => Promise<string | null>) {
  tokenGetter = getter;
}

async function headers(json: boolean): Promise<Record<string, string>> {
  const token = await tokenGetter();
  if (!token) throw new ApiError('Please sign in first.', 401, 'unauthorized');
  const model = selectedModel();
  return { Authorization: `Bearer ${token}`, ...(json ? { 'Content-Type': 'application/json' } : {}), ...(model !== 'auto' ? { 'X-Noetix-Model': model } : {}) };
}

/* ------------------------------------------------------------------ model choice */

/**
 * The model the user picked, kept on this device and sent with every AI request as
 * X-Noetix-Model (as the extension does). The backend still checks it against the plan.
 */
const MODEL_KEY = 'noetix.v2.model';
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/;
export function selectedModel(): string {
  const v = localStorage.getItem(MODEL_KEY) ?? 'auto';
  return MODEL_ID.test(v) ? v : 'auto';
}
export function setSelectedModel(id: string) {
  localStorage.setItem(MODEL_KEY, MODEL_ID.test(id) ? id : 'auto');
  window.dispatchEvent(new Event('noetix-model'));
}
export interface ModelInfo {
  id: string; display_name: string; provider: string; description: string | null; tier: string;
  speed: 'fast' | 'thinking' | null; is_default: boolean; locked: boolean; required_plan: { id: string; name: string } | null; credits: number;
}
export interface ModelCatalog { plan: { id: string; name: string }; default: string | null; models: ModelInfo[] }
export const getModels = () => call<ModelCatalog>('/models', {}, 'Could not load AI models');

async function call<T>(path: string, init: RequestInit = {}, fallback = 'Something went wrong'): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${apiBase()}${path}`, { ...init, headers: { ...(await headers(Boolean(init.body))), ...(init.headers as Record<string, string> | undefined) } });
  } catch (cause) {
    if (cause instanceof ApiError) throw cause;
    throw new ApiError('Could not reach Noetix. Check your connection and try again.', 0, 'network');
  }
  if (!response.ok) {
    const error = await parseError(response, fallback);
    if (error.code === 'not_enough_credits') creditsChanged();
    throw error;
  }
  if (response.status === 204) return undefined as T;
  const body = (await response.json()) as T;
  if (init.method === 'POST' && /\/(draft|rewrite)$|note-draft$/.test(path)) creditsChanged((body as { usage?: unknown }).usage);
  return body;
}
/** For lib/credits; pages use the named helpers below. */
export const callApi = call;

type SseEvent = Record<string, unknown> & { type?: string };

/** POST or GET a server-sent-events endpoint and hand each `data:` event to `onEvent`. */
async function stream(path: string, init: RequestInit, fallback: string, onEvent: (event: SseEvent) => void, signal?: AbortSignal): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${apiBase()}${path}`, { ...init, signal, headers: await headers(Boolean(init.body)) });
  } catch (cause) {
    if (cause instanceof ApiError || (cause instanceof DOMException && cause.name === 'AbortError')) throw cause;
    throw new ApiError('Could not reach Noetix. Check your connection and try again.', 0, 'network');
  }
  if (!response.ok || !response.body) {
    const error = await parseError(response, fallback);
    if (error.code === 'not_enough_credits') creditsChanged();
    throw error;
  }
  let usage: unknown = null;
  try {
    await readEvents(response, fallback, (event) => { if (event.usage) usage = event.usage; onEvent(event); });
  } finally {
    creditsChanged(usage);
  }
}

/* ------------------------------------------------------------------ generations that outlive the page */

/** A quiz, flashcard set or slide deck being made. It keeps going on the server when the page
 * reloads or the tab changes; `findRunningJob` finds it again and `resume` follows it. */
export type JobKind = 'quiz' | 'flashcards' | 'deck' | 'whiteboard';
export interface JobHandlers { onJob?: (id: string, total: number | null) => void }
/** Start a new generation (POST `path`) or follow a running one again (`resume` = its id). */
function generation(path: string, body: Record<string, unknown>, resume?: string): [string, RequestInit] {
  return resume ? [`/study-jobs/${encodeURIComponent(resume)}/events`, {}] : [path, { method: 'POST', body: JSON.stringify(body) }];
}
function jobEvent(e: SseEvent, h: JobHandlers): boolean {
  if (e.type !== 'job' || typeof e.id !== 'string') return false;
  h.onJob?.(e.id, typeof e.total === 'number' ? e.total : null);
  return true;
}
/** The newest generation of this kind still running for this item, if any. */
export async function findRunningJob(contentId: string | null, kind: JobKind): Promise<string | null> {
  try {
    const item = contentId ? `content_id=${encodeURIComponent(contentId)}&` : '';
    const body = await call<{ items?: { id?: unknown }[] }>(`/study-jobs?${item}kind=${kind}`, {}, 'Could not check');
    const id = body.items?.[0]?.id;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}
/** Cancel: stops the generation on the server too (closing the page no longer does). */
export const stopJob = (id: string) => call<void>(`/study-jobs/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Could not stop it').catch(() => undefined);

async function readEvents(response: Response, fallback: string, onEvent: (event: SseEvent) => void): Promise<void> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const line = (raw: string) => {
    const t = raw.trim();
    if (!t.startsWith('data:')) return;
    let event: SseEvent;
    try {
      event = JSON.parse(t.slice(5).trim()) as SseEvent;
    } catch {
      return;
    }
    if (event.type === 'error') throw errorFrom(response.status, { error: event }, fallback);
    onEvent(event);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let i = buffer.indexOf('\n');
    while (i !== -1) {
      line(buffer.slice(0, i));
      buffer = buffer.slice(i + 1);
      i = buffer.indexOf('\n');
    }
  }
  if (buffer.trim()) line(buffer);
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/* ------------------------------------------------------------------ account */

export type OutputLanguage = 'auto' | 'en' | 'ar' | 'ar-SA' | 'ar-EG' | 'es' | 'fr' | 'de' | 'pt' | 'hi' | 'ja' | 'ko' | 'zh';
export interface Preferences {
  language: OutputLanguage;
  video_summary_type: 'quick' | 'detailed' | 'transcript';
  webpage_summary_type: 'quick' | 'detailed';
  auto_open_youtube: boolean;
  default_tab: 'summary' | 'transcript' | 'notes' | 'chat';
  slide_theme: ThemeId | null;
  slide_length: DeckLength;
}
export const DEFAULT_PREFERENCES: Preferences = {
  language: 'auto',
  video_summary_type: 'detailed',
  webpage_summary_type: 'detailed',
  auto_open_youtube: true,
  default_tab: 'summary',
  slide_theme: null,
  slide_length: 'standard',
};

export const getPreferences = async (): Promise<Preferences> => ({ ...DEFAULT_PREFERENCES, ...(await call<Partial<Preferences>>('/auth/preferences', {}, 'Could not load your preferences')) });
export const savePreferences = (prefs: Preferences) => call<Preferences>('/auth/preferences', { method: 'PUT', body: JSON.stringify(prefs) }, 'Could not save your preferences');
export const getMe = () => call<{ id: string; display_name: string | null; email?: string | null }>('/auth/me', {}, 'Could not load your account');
export const deleteAccount = () => call<void>('/auth/account', { method: 'DELETE' }, 'Could not delete your account');

export interface NotionInfo { connected: boolean; workspace_name?: string | null }
export const getNotion = () => call<NotionInfo>('/integrations/notion', {}, 'Could not check Notion');
export const connectNotion = () => call<{ authorize_url?: string }>('/integrations/notion/connect', { method: 'POST' }, 'Could not start the Notion connection');
export const disconnectNotion = () => call<void>('/integrations/notion', { method: 'DELETE' }, 'Could not disconnect Notion');

/* ------------------------------------------------------------------ billing */

export interface PlanQuota { key: string; label: string; limit: number | null; period: string; unlimited: boolean; included: boolean; text: string }
export interface PlanFeature { key: string; label: string; included: boolean }
export interface PlanCard {
  id: string;
  name: string;
  description: string | null;
  badge: string | null;
  price_usd_monthly: number | null;
  quotas: PlanQuota[];
  features: PlanFeature[];
  credits_monthly: number | null;
  /** Models dearer than 1× on this plan, with their multiplier. */
  credit_costs: { model: string; tier: string; credits: number }[];
}
export interface CreditPricing { actions: Record<string, number>; packs: { id: string; credits: number; price_usd: number }[]; welcome: number; welcome_days: number }
export const getPricing = async (): Promise<{ plans: PlanCard[]; credits: CreditPricing | null }> => {
  const response = await fetch(`${apiBase()}/plans`).catch(() => null);
  if (!response?.ok) throw new ApiError('Could not load the plans.', response?.status ?? 0);
  const body = (await response.json()) as { plans?: PlanCard[]; credits?: CreditPricing };
  return { plans: Array.isArray(body.plans) ? body.plans : [], credits: body.credits ?? null };
};
export const getPlans = async (): Promise<PlanCard[]> => (await getPricing()).plans;

export interface BillingMe {
  plan: { id: string; name: string; price_usd_monthly: number | null };
  subscription: { provider: string; manage_url: string | null } | null;
  status: string;
  cancel_at_period_end: boolean;
  can_cancel: boolean;
  period_start: string;
  period_end: string;
}
export const getBillingMe = () => call<BillingMe>('/billing/me', {}, 'Could not load your plan');

export interface QuotaState { key: string; label: string; text: string; used: number; limit: number | null; remaining: number | null; unlimited: boolean }
export async function getEntitlements(): Promise<{ plan: { id: string; name: string }; quotas: QuotaState[] }> {
  const body = await call<{ plan: { id: string; name: string }; quotas?: Record<string, unknown>[] }>('/billing/entitlements', {}, 'Could not load your usage');
  const quotas = (body.quotas ?? []).map((q) => ({
    key: str(q.key),
    label: str(q.label),
    text: str(q.text),
    used: num(q.used),
    limit: typeof q.limit === 'number' ? q.limit : null,
    remaining: typeof q.remaining === 'number' ? q.remaining : null,
    unlimited: Boolean(q.unlimited),
  }));
  return { plan: body.plan, quotas };
}
export async function startCheckout(planId: string): Promise<string> {
  const body = await call<{ checkout_url?: string }>('/billing/checkout', { method: 'POST', body: JSON.stringify({ plan_id: planId }) }, 'Could not open checkout');
  if (!body.checkout_url) throw new ApiError('Checkout is not available right now.', 0);
  return body.checkout_url;
}
export const cancelPlan = () => call<unknown>('/billing/cancel', { method: 'POST' }, 'Could not cancel your plan');

/* ------------------------------------------------------------------ library */

export type SourceType = 'youtube' | 'webpage' | 'pdf';
export interface LibraryItem {
  id: string;
  source_type: SourceType;
  source_id: string;
  url: string;
  title: string;
  updated_at: string;
  has_summary: boolean;
  notes_count: number;
  highlights_count: number;
  decks_count?: number;
}
export interface Note { id: string; body: string; start_seconds: number | null; source_text: string | null; created_at: string | null }
export interface Highlight { id: string; selected_text: string; color: string; anchor_data?: Record<string, string> | null; created_at: string | null }
export interface Segment { text: string; start_seconds: number }
export interface ItemDetail {
  id: string;
  source_type: SourceType;
  source_id: string;
  url: string;
  title: string;
  page_count?: number;
  summary: { id: string; type: string; text: string } | null;
  notes: Note[];
  highlights: Highlight[];
  conversations: { id: string; title: string; updated_at: string }[];
  transcript: { language: string | null; segments: Segment[] } | null;
  /** PDFs: the file itself is kept in the user's account. */
  has_cloud_file?: boolean;
  cloud_storage_configured?: boolean;
}

function detail(raw: Record<string, unknown>, sourceType: SourceType, sourceId: string): ItemDetail {
  return {
    id: str(raw.id),
    source_type: sourceType,
    source_id: sourceId,
    url: str(raw.url),
    title: str(raw.title) || 'Untitled',
    page_count: typeof raw.page_count === 'number' ? raw.page_count : undefined,
    summary: (raw.summary as ItemDetail['summary']) ?? null,
    notes: Array.isArray(raw.notes) ? (raw.notes as Note[]) : [],
    highlights: Array.isArray(raw.highlights) ? (raw.highlights as Highlight[]) : [],
    conversations: Array.isArray(raw.conversations) ? (raw.conversations as ItemDetail['conversations']) : [],
    transcript: (raw.transcript as ItemDetail['transcript']) ?? null,
    has_cloud_file: raw.has_cloud_file === true,
    cloud_storage_configured: raw.cloud_storage_configured === true,
  };
}

export async function listLibrary(params: { sourceType?: SourceType | 'all'; hasSlides?: boolean; q?: string; limit?: number; offset?: number } = {}) {
  const s = new URLSearchParams({ limit: String(params.limit ?? 30), offset: String(params.offset ?? 0) });
  if (params.sourceType && params.sourceType !== 'all') s.set('source_type', params.sourceType);
  if (params.hasSlides) s.set('has_slides', 'true');
  if (params.q?.trim()) s.set('q', params.q.trim());
  return call<{ items: LibraryItem[]; total: number; has_more: boolean }>(`/content/library?${s}`, {}, 'Could not load your library');
}
export async function getItem(sourceType: SourceType, sourceId: string): Promise<ItemDetail> {
  const raw = await call<Record<string, unknown>>(`/content/${sourceType}/${encodeURIComponent(sourceId)}`, {}, 'Could not open this item');
  return detail(raw, sourceType, sourceId);
}
export const deleteItem = (contentId: string) => call<void>(`/content/${encodeURIComponent(contentId)}`, { method: 'DELETE' }, 'Could not delete this item');

/* ------------------------------------------------------------------ youtube */

export async function loadTranscript(videoId: string, signal?: AbortSignal): Promise<{ title: string; language: string | null; segments: Segment[]; contentId: string }> {
  let segments: Segment[] = [];
  let result: Record<string, unknown> = {};
  await stream(`/transcripts/youtube/${encodeURIComponent(videoId)}/stream`, { method: 'GET' }, 'Could not load the transcript', (e) => {
    if (e.type === 'chunk' && Array.isArray(e.segments)) segments = segments.concat(e.segments as Segment[]);
    else if (e.type === 'result' && e.data && typeof e.data === 'object') result = e.data as Record<string, unknown>;
  }, signal);
  return { title: str(result.title) || 'YouTube video', language: str(result.language) || null, segments, contentId: str(result.content_id) };
}

export interface StreamHandlers { onDelta: (text: string) => void; onStage?: (message: string) => void }

export async function streamVideoSummary(input: { videoId: string; title: string; type: Preferences['video_summary_type']; force?: boolean }, h: StreamHandlers, signal?: AbortSignal) {
  let text = '';
  await stream('/summaries/stream', {
    method: 'POST',
    body: JSON.stringify({ video_title: input.title.slice(0, 500), source_url: `https://www.youtube.com/watch?v=${input.videoId}`, summary_type: input.type, force_regenerate: Boolean(input.force) }),
  }, 'Could not summarize this video', (e) => {
    if (e.type === 'delta' && typeof e.text === 'string') { text += e.text; h.onDelta(e.text); }
    else if (e.type === 'stage' && typeof e.message === 'string') h.onStage?.(e.message);
  }, signal);
  return text.trim();
}

/* ------------------------------------------------------------------ chat, notes, highlights */

export async function streamChat(input: { contentId: string; conversationId: string | null; body: string }, onDelta: (t: string) => void, signal?: AbortSignal) {
  let conversationId = input.conversationId;
  await stream(`/chat/${encodeURIComponent(input.contentId)}/messages`, { method: 'POST', body: JSON.stringify({ body: input.body, conversation_id: input.conversationId }) }, 'Could not send your message', (e) => {
    if (e.type === 'delta' && typeof e.text === 'string') onDelta(e.text);
    else if (e.type === 'done' && typeof e.conversation_id === 'string') conversationId = e.conversation_id;
  }, signal);
  return { conversationId };
}
export const getConversation = (id: string) => call<{ id: string; messages: { role: 'user' | 'assistant'; body: string }[] }>(`/chat/conversations/${encodeURIComponent(id)}`, {}, 'Could not load the conversation');

export const createNote = (contentId: string, input: { body: string; start_seconds?: number | null; source_text?: string | null }) =>
  call<Note>(`/content/${encodeURIComponent(contentId)}/notes`, { method: 'POST', body: JSON.stringify(input) }, 'Could not save your note');
/** A note about a PDF or web-page passage (or the whole document when no text is given). */
export const draftPassageNote = (contentId: string, selectedText: string | null, instruction = '') =>
  call<{ body: string; source_text?: string }>('/content/webpage-note-draft', { method: 'POST', body: JSON.stringify({ content_id: contentId, selected_text: selectedText ? selectedText.slice(0, 20_000) : null, instruction }) }, 'Could not draft a note');
export const draftVideoNote = (contentId: string, startSeconds: number, instruction = '') =>
  call<{ body: string; source_text?: string }>(`/content/${encodeURIComponent(contentId)}/notes/draft`, { method: 'POST', body: JSON.stringify({ start_seconds: startSeconds, instruction }) }, 'Could not draft a note');
export const deleteNote = (noteId: string) => call<void>(`/content/notes/${encodeURIComponent(noteId)}`, { method: 'DELETE' }, 'Could not delete the note');
/** Videos anchor a highlight to its time range (start_seconds/end_seconds, as strings). */
export const createHighlight = (contentId: string, selectedText: string, anchor: Record<string, string> = {}, color = 'yellow') =>
  call<Highlight>(`/content/${encodeURIComponent(contentId)}/highlights`, { method: 'POST', body: JSON.stringify({ selected_text: selectedText.slice(0, 20_000), color, anchor_data: { exact: selectedText.slice(0, 2000), ...anchor } }) }, 'Could not save the highlight');
export const deleteHighlight = (id: string) => call<void>(`/content/highlights/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Could not delete the highlight');

/* ------------------------------------------------------------------ pdf + text */

export async function savePdf(input: { fileName: string; title: string; fileSha256: string; pages: string[]; outline: { title: string; page: number; depth: number }[] }): Promise<ItemDetail> {
  const raw = await call<Record<string, unknown>>('/content/pdf', {
    method: 'POST',
    body: JSON.stringify({ url: null, file_name: input.fileName, title: input.title.slice(0, 500), file_sha256: input.fileSha256, pages: input.pages, outline: input.outline }),
  }, 'Could not save this PDF');
  return detail(raw, 'pdf', input.fileSha256);
}
export async function streamPdfSummary(contentId: string, type: 'quick' | 'detailed', h: StreamHandlers, force = false, signal?: AbortSignal) {
  let text = '';
  await stream('/summaries/pdf/stream', { method: 'POST', body: JSON.stringify({ content_id: contentId, summary_type: type, force_regenerate: force }) }, 'Could not summarize this PDF', (e) => {
    if (e.type === 'delta' && typeof e.text === 'string') { text += e.text; h.onDelta(e.text); }
    else if (e.type === 'stage' && typeof e.message === 'string') h.onStage?.(e.message);
  }, signal);
  return text.trim();
}
/** Explain a passage the person selected in a PDF (the passage-summary endpoint works for any saved document). */
export async function streamPassage(contentId: string, selection: string, h: StreamHandlers) {
  let text = '';
  await stream('/summaries/webpage/stream', { method: 'POST', body: JSON.stringify({ content_id: contentId, selection_text: selection.slice(0, 20_000), summary_type: 'quick', force_regenerate: false }) }, 'Could not explain this passage', (e) => {
    if (e.type === 'delta' && typeof e.text === 'string') { text += e.text; h.onDelta(e.text); }
  });
  return text.trim();
}

/**
 * Pasted text has no source of its own, so it is saved as a document in the library under a
 * stable noetixhub.com address made from its hash. Slides are then made from that item.
 */
export async function saveText(title: string, text: string): Promise<ItemDetail> {
  const bytes = new TextEncoder().encode(text);
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
  const raw = await call<Record<string, unknown>>('/content/webpage', {
    method: 'POST',
    body: JSON.stringify({ url: `https://noetixhub.com/text/${hash}`, title: title.slice(0, 500) || 'Pasted text', extracted_text: text.slice(0, 160_000) }),
  }, 'Could not save your text');
  return detail(raw, 'webpage', str(raw.page_id) || hash);
}

/* ------------------------------------------------------------------ slides */

export interface SavedDeck { id: string; contentId: string; revision: number; sourceType: string; sourceId: string; sourceUrl: string; deck: Deck; slideCount?: number; updatedAt?: string }
export function readDeck(raw: unknown): SavedDeck {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const deck = normalizeDeck(v.deck);
  return {
    id: str(v.id), contentId: str(v.content_id), revision: num(v.revision, 1), sourceType: str(v.source_type), sourceId: str(v.source_id), sourceUrl: str(v.source_url), deck,
    slideCount: num(v.slide_count, deck.slides.length), updatedAt: str(v.updated_at) || undefined,
  };
}

export async function streamDeck(
  input: { contentId?: string; youtubeUrl?: string; theme?: ThemeId | null; length?: DeckLength; language?: string | null; instructions?: string },
  h: { onStage?: (m: string) => void; onSlide?: (index: number, slide: Slide) => void } & JobHandlers,
  signal?: AbortSignal,
  resume?: string,
): Promise<SavedDeck> {
  let saved: SavedDeck | null = null;
  const body: Record<string, unknown> = { theme: input.theme ?? null, length: input.length ?? null, language: input.language && input.language !== 'auto' ? input.language : null };
  if (input.instructions?.trim()) body.instructions = input.instructions.trim().slice(0, 600);
  if (input.contentId) body.content_id = input.contentId;
  else body.source_url = input.youtubeUrl;
  const [path, init] = generation('/decks/stream', body, resume);
  await stream(path, init, 'Could not make your slides', (e) => {
    if (jobEvent(e, h)) return;
    if (e.type === 'stage' && typeof e.message === 'string') h.onStage?.(e.message);
    else if (e.type === 'slide' && e.slide) h.onSlide?.(num(e.index), e.slide as Slide);
    else if (e.type === 'deck') saved = readDeck(e);
  }, signal);
  if (!saved) throw new ApiError('The slides did not finish. Please try again.', 0);
  return saved;
}
export const getDeck = async (id: string) => readDeck(await call<unknown>(`/decks/${encodeURIComponent(id)}`, {}, 'Could not open these slides'));
/** Every deck the user made, newest edit first (cover slide only). */
export async function listAllDecks(): Promise<SavedDeck[]> {
  const body = await call<{ items?: unknown[] }>('/decks', {}, 'Could not load your slides');
  return (body.items ?? []).map(readDeck);
}
export async function listDecks(contentId: string): Promise<SavedDeck[]> {
  const body = await call<{ items?: unknown[] }>(`/decks?content_id=${encodeURIComponent(contentId)}`, {}, 'Could not load your slides');
  return (body.items ?? []).map(readDeck);
}
export async function saveDeck(saved: SavedDeck, deck: Deck): Promise<SavedDeck> {
  const response = await fetch(`${apiBase()}/decks/${encodeURIComponent(saved.id)}`, {
    method: 'PATCH',
    headers: await headers(true),
    body: JSON.stringify({ base_revision: saved.revision, title: deck.title, theme: deck.theme, slides: deck.slides, labels: deck.labels }),
  });
  if (response.status === 409) {
    const body = (await response.json().catch(() => null)) as { deck?: unknown } | null;
    if (body?.deck) {
      // Someone saved meanwhile (another tab): apply this edit on top of what is saved now.
      const fresh = readDeck(body.deck);
      return saveDeck(fresh, deck);
    }
  }
  if (!response.ok) throw await parseError(response, 'Could not save your slides');
  return readDeck(await response.json());
}

/** One slide rewritten by the AI. It is returned, not saved: the editor applies it as an undoable edit. */
export async function rewriteSlide(deckId: string, slide: Slide, instruction: string): Promise<{ slide: Slide; left: number }> {
  const body = await call<{ slide: unknown; rewrites_left: number }>(
    `/decks/${encodeURIComponent(deckId)}/slides/${encodeURIComponent(slide.id)}/rewrite`,
    { method: 'POST', body: JSON.stringify({ instruction: instruction.trim().slice(0, 300) || null, slide }) },
    'Could not rewrite this slide',
  );
  const fresh = normalizeSlide(body.slide);
  if (!fresh) throw new ApiError('The rewrite didn’t come out right. Please try again.', 0);
  return { slide: { ...fresh, id: slide.id }, left: num(body.rewrites_left) };
}

/* ------------------------------------------------------------------ helpers */

export function formatSeconds(total: number): string {
  const s = Math.max(0, Math.floor(total));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** The 11-character id from any YouTube link (watch, youtu.be, shorts, embed, live). */
export function youtubeId(input: string): string | null {
  const raw = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
  try {
    const url = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    const host = url.hostname.replace(/^www\.|^m\.|^music\./, '');
    let id: string | null = null;
    if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0] ?? null;
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      id = url.searchParams.get('v');
      const m = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
      if (!id && m) id = m[1] ?? null;
    }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ exports */

export type ExportScope = 'summary' | 'transcript' | 'notes' | 'highlights' | 'all';
/** Builds `Noetix/<section>/<name>/<Document>` pages under the user's Notion target page. */
export const exportToNotion = (input: { contentId: string; name: string; scope: ExportScope; documents: { kind: string; markdown: string }[] }) =>
  call<{ page_url: string }>('/exports/notion', { method: 'POST', body: JSON.stringify({ content_id: input.contentId, name: input.name, scope: input.scope, documents: input.documents }) }, 'Notion export failed');
/** Spends the Notion/Obsidian export allowance before Obsidian opens. */
export const trackObsidianExport = (contentId: string, scope: ExportScope) =>
  call<void>('/exports/obsidian', { method: 'POST', body: JSON.stringify({ content_id: contentId, scope }) }, 'Obsidian export failed');

/* ---------- PDF files kept in the account (Cloudflare R2) ---------- */
/** Uploads the file straight to storage, then has the server check and record it. */
export async function uploadPdfFile(pdfId: string, bytes: ArrayBuffer): Promise<void> {
  const id = encodeURIComponent(pdfId);
  const target = await call<{ upload_url: string; content_type: string }>(`/content/pdf/${id}/upload-url`, { method: 'POST', body: JSON.stringify({ file_size_bytes: bytes.byteLength }) }, 'Could not save the file to your account');
  let put: Response;
  try {
    put = await fetch(target.upload_url, { method: 'PUT', body: bytes, headers: { 'Content-Type': target.content_type || 'application/pdf' } });
  } catch {
    throw new ApiError('Could not upload the file. Check your connection and try again.', 0, 'network');
  }
  if (!put.ok) throw new ApiError('Could not upload the file to your account.', put.status);
  await call(`/content/pdf/${id}/confirm-upload`, { method: 'POST' }, 'Could not save the file to your account');
}

/** The file from the account, or null when it isn't kept there. */
export async function downloadPdfFile(pdfId: string): Promise<ArrayBuffer | null> {
  let link: { download_url: string };
  try {
    link = await call<{ download_url: string }>(`/content/pdf/${encodeURIComponent(pdfId)}/download-url`, {}, 'Could not open the file');
  } catch (cause) {
    if (cause instanceof ApiError && (cause.status === 404 || cause.status === 503)) return null;
    throw cause;
  }
  const res = await fetch(link.download_url).catch(() => null);
  if (!res?.ok) throw new ApiError('Could not download the file from your account.', res?.status ?? 0);
  return res.arrayBuffer();
}

// ─────────────────────────── quizzes ───────────────────────────

export type Difficulty = 'easy' | 'medium' | 'hard';
/** Where a question or card comes from: a second in the video or a page of the PDF. */
export type SourcePoint = { t?: number; p?: number } | null;
export interface QuizQuestion { id: string; type: 'mcq' | 'true_false'; question: string; options: string[]; answer: number; explanation: string; src: SourcePoint }
export interface QuizResult { questionId: string; choice: number | null; correct: boolean }
export interface QuizAttempt { id: string; score: number; total: number; answers: QuizResult[]; createdAt: string }
export interface Quiz {
  id: string; contentId: string; title: string; dir: 'ltr' | 'rtl'; difficulty: Difficulty; questionCount: number;
  questions: QuizQuestion[]; attempts: QuizAttempt[]; attemptsCount: number; bestScore: number | null; lastScore: number | null;
  sourceTitle: string; sourceType: SourceType; sourceId: string; updatedAt: string;
}

const source = (v: Record<string, unknown>) => {
  const k = str(v.source_type);
  return { sourceType: (k === 'pdf' || k === 'webpage' ? k : 'youtube') as SourceType, sourceId: str(v.source_id) };
};

const point = (v: unknown): SourcePoint => {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.t === 'number') return { t: o.t };
  if (typeof o.p === 'number') return { p: o.p };
  return null;
};

function readQuestion(raw: unknown): QuizQuestion {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const options = Array.isArray(v.options) ? v.options.map(str) : [];
  return { id: str(v.id), type: v.type === 'true_false' ? 'true_false' : 'mcq', question: str(v.question), options, answer: num(v.answer), explanation: str(v.explanation), src: point(v.src) };
}

function readAttempt(raw: unknown): QuizAttempt {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const answers = Array.isArray(v.answers) ? v.answers.map((a) => {
    const o = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>;
    return { questionId: str(o.question_id), choice: typeof o.choice === 'number' ? o.choice : null, correct: o.correct === true };
  }) : [];
  return { id: str(v.id), score: num(v.score), total: num(v.total), answers, createdAt: str(v.created_at) };
}

export function readQuiz(raw: unknown): Quiz {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const questions = Array.isArray(v.questions) ? v.questions.map(readQuestion) : [];
  const attempts = Array.isArray(v.attempts) ? v.attempts.map(readAttempt) : [];
  const d = str(v.difficulty);
  return {
    id: str(v.id), contentId: str(v.content_id), title: str(v.title), dir: v.dir === 'rtl' ? 'rtl' : 'ltr',
    difficulty: d === 'easy' || d === 'hard' ? d : 'medium', questionCount: num(v.question_count, questions.length), questions, attempts,
    attemptsCount: num(v.attempts_count, attempts.length), bestScore: typeof v.best_score === 'number' ? v.best_score : null,
    lastScore: typeof v.last_score === 'number' ? v.last_score : attempts[0]?.score ?? null, sourceTitle: str(v.source_title), ...source(v), updatedAt: str(v.updated_at),
  };
}

export async function streamQuiz(
  input: { contentId: string; count: 5 | 10 | 15; difficulty: Difficulty; instructions?: string },
  h: { onStage?: (m: string) => void; onQuestion?: (index: number, q: QuizQuestion) => void; onReset?: () => void } & JobHandlers,
  signal?: AbortSignal,
  resume?: string,
): Promise<Quiz> {
  let saved: Quiz | null = null;
  const body: Record<string, unknown> = { content_id: input.contentId, count: input.count, difficulty: input.difficulty };
  if (input.instructions?.trim()) body.instructions = input.instructions.trim().slice(0, 600);
  const [path, init] = generation('/quizzes/stream', body, resume);
  await stream(path, init, 'Could not make your quiz', (e) => {
    if (jobEvent(e, h)) return;
    if (e.type === 'stage' && typeof e.message === 'string') h.onStage?.(e.message);
    else if (e.type === 'question') h.onQuestion?.(num(e.index), readQuestion(e.question));
    else if (e.type === 'reset') h.onReset?.();
    else if (e.type === 'quiz') saved = readQuiz(e);
  }, signal);
  if (!saved) throw new ApiError('The quiz did not finish. Please try again.', 0);
  return saved;
}
export async function listQuizzes(contentId?: string): Promise<Quiz[]> {
  const q = contentId ? `?content_id=${encodeURIComponent(contentId)}` : '';
  const body = await call<{ items?: unknown[] }>(`/quizzes${q}`, {}, 'Could not load your quizzes');
  return (body.items ?? []).map(readQuiz);
}
export const getQuiz = async (id: string) => readQuiz(await call<unknown>(`/quizzes/${encodeURIComponent(id)}`, {}, 'Could not open this quiz'));
export const deleteQuiz = (id: string) => call<void>(`/quizzes/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Could not delete this quiz');
export async function submitAttempt(quizId: string, answers: { questionId: string; choice: number | null }[]): Promise<QuizAttempt> {
  const body = { answers: answers.map((a) => ({ question_id: a.questionId, choice: a.choice })) };
  return readAttempt(await call<unknown>(`/quizzes/${encodeURIComponent(quizId)}/attempts`, { method: 'POST', body: JSON.stringify(body) }, 'Could not save your answers'));
}

// ─────────────────────────── flashcards ───────────────────────────

export type Rating = 'again' | 'hard' | 'good' | 'easy';
export interface Flashcard {
  id: string; deckId: string; position: number; front: string; back: string; src: SourcePoint; dueAt: string;
  reps: number; lapses: number; next: Record<Rating, number>;
}
export interface FlashSet {
  id: string; contentId: string; title: string; dir: 'ltr' | 'rtl'; cardCount: number; dueCount: number; newCount: number;
  cards: Flashcard[]; sourceTitle: string; sourceType: SourceType; sourceId: string; updatedAt: string;
}

export function readCard(raw: unknown): Flashcard {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const n = (v.next && typeof v.next === 'object' ? v.next : {}) as Record<string, unknown>;
  return {
    id: str(v.id), deckId: str(v.deck_id), position: num(v.position), front: str(v.front), back: str(v.back), src: point(v.src), dueAt: str(v.due_at),
    reps: num(v.reps), lapses: num(v.lapses), next: { again: num(n.again), hard: num(n.hard), good: num(n.good), easy: num(n.easy) },
  };
}

export function readSet(raw: unknown): FlashSet {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const cards = Array.isArray(v.cards) ? v.cards.map(readCard) : [];
  return {
    id: str(v.id), contentId: str(v.content_id), title: str(v.title), dir: v.dir === 'rtl' ? 'rtl' : 'ltr', cardCount: num(v.card_count, cards.length),
    dueCount: num(v.due_count), newCount: num(v.new_count), cards, sourceTitle: str(v.source_title), ...source(v), updatedAt: str(v.updated_at),
  };
}

export async function streamFlashcards(
  input: { contentId: string; count: 10 | 20 | 30; instructions?: string },
  h: { onStage?: (m: string) => void; onCard?: (index: number, card: { front: string; back: string }) => void; onReset?: () => void } & JobHandlers,
  signal?: AbortSignal,
  resume?: string,
): Promise<FlashSet> {
  let saved: FlashSet | null = null;
  const body: Record<string, unknown> = { content_id: input.contentId, count: input.count };
  if (input.instructions?.trim()) body.instructions = input.instructions.trim().slice(0, 600);
  const [path, init] = generation('/flashcards/stream', body, resume);
  await stream(path, init, 'Could not make your flashcards', (e) => {
    if (jobEvent(e, h)) return;
    if (e.type === 'stage' && typeof e.message === 'string') h.onStage?.(e.message);
    else if (e.type === 'card' && e.card && typeof e.card === 'object') {
      const c = e.card as Record<string, unknown>;
      h.onCard?.(num(e.index), { front: str(c.front), back: str(c.back) });
    } else if (e.type === 'reset') h.onReset?.();
    else if (e.type === 'set') saved = readSet(e);
  }, signal);
  if (!saved) throw new ApiError('The flashcards did not finish. Please try again.', 0);
  return saved;
}
export async function listFlashSets(contentId?: string): Promise<FlashSet[]> {
  const q = contentId ? `?content_id=${encodeURIComponent(contentId)}` : '';
  const body = await call<{ items?: unknown[] }>(`/flashcards${q}`, {}, 'Could not load your flashcards');
  return (body.items ?? []).map(readSet);
}
export const getFlashSet = async (id: string) => readSet(await call<unknown>(`/flashcards/${encodeURIComponent(id)}`, {}, 'Could not open these flashcards'));
export const deleteFlashSet = (id: string) => call<void>(`/flashcards/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Could not delete these flashcards');
export async function reviewQueue(setId?: string, limit?: number): Promise<{ items: Flashcard[]; dueCount: number }> {
  const params = new URLSearchParams();
  if (setId) params.set('deck_id', setId);
  if (limit) params.set('limit', String(limit));
  const q = params.size ? `?${params}` : '';
  const body = await call<{ items?: unknown[]; due_count?: number }>(`/flashcards/review${q}`, {}, 'Could not load your cards');
  return { items: (body.items ?? []).map(readCard), dueCount: num(body.due_count) };
}
export async function rateCard(card: Flashcard, rating: Rating): Promise<Flashcard> {
  return readCard(await call<unknown>(`/flashcards/${encodeURIComponent(card.deckId)}/cards/${encodeURIComponent(card.id)}/review`,
    { method: 'POST', body: JSON.stringify({ rating }) }, 'Could not save your answer'));
}
export async function addCard(setId: string, front: string, back: string): Promise<Flashcard> {
  return readCard(await call<unknown>(`/flashcards/${encodeURIComponent(setId)}/cards`, { method: 'POST', body: JSON.stringify({ front, back }) }, 'Could not add the card'));
}
export async function updateCard(card: Flashcard, patch: { front?: string; back?: string }): Promise<Flashcard> {
  return readCard(await call<unknown>(`/flashcards/${encodeURIComponent(card.deckId)}/cards/${encodeURIComponent(card.id)}`,
    { method: 'PATCH', body: JSON.stringify(patch) }, 'Could not save the card'));
}
export const deleteCard = (card: Flashcard) =>
  call<void>(`/flashcards/${encodeURIComponent(card.deckId)}/cards/${encodeURIComponent(card.id)}`, { method: 'DELETE' }, 'Could not delete the card');

// ─────────────────────────── whiteboard ───────────────────────────

export async function streamWhiteboard(
  input: { contentId: string; style: BoardStyle; language?: string | null; voices?: string[]; instructions?: string },
  h: { onStage?: (m: string) => void; onMeta?: (meta: BoardMeta) => void; onStep?: (index: number, step: BoardStep) => void; onReset?: () => void },
  signal?: AbortSignal,
  resume?: string,
): Promise<{ stepCount: number }> {
  let stepCount = 0;
  const body: Record<string, unknown> = {
    content_id: input.contentId,
    style: input.style,
    language: input.language && input.language !== 'auto' ? input.language : null,
  };
  if (input.voices?.length) body.voices = input.voices;
  if (input.instructions?.trim()) body.instructions = input.instructions.trim().slice(0, 600);
  const [path, init] = generation('/whiteboard/stream', body, resume);
  await stream(path, init, 'Could not start the whiteboard lesson', (e) => {
    if (e.type === 'stage' && typeof e.message === 'string') h.onStage?.(e.message);
    else if (e.type === 'meta') h.onMeta?.(readBoardMeta(e));
    else if (e.type === 'step') {
      const step = readBoardStep(e.step);
      if (step) {
        stepCount += 1;
        h.onStep?.(num(e.index), step);
      }
    } else if (e.type === 'reset') {
      stepCount = 0;
      h.onReset?.();
    } else if (e.type === 'done') {
      stepCount = num(e.step_count, stepCount);
    }
  }, signal);
  return { stepCount };
}

/** Who can teach, and in which language; the first of a language is its default. */
export interface TutorVoice { id: string; language: OutputLanguage; name: string; gender: 'woman' | 'man'; tone: string }
export const listVoices = async () => (await call<{ voices: TutorVoice[] }>('/whiteboard/voices', {}, 'Could not load the voices')).voices;

const BOARD_LANGUAGE_KEY = 'noetix-board-language';
/** The language last picked for lessons on this device; 'auto' follows the source. */
export function getBoardLanguage(): OutputLanguage {
  try { return (localStorage.getItem(BOARD_LANGUAGE_KEY) as OutputLanguage | null) ?? 'auto'; } catch { return 'auto'; }
}
export function saveBoardLanguage(language: OutputLanguage): void {
  try { localStorage.setItem(BOARD_LANGUAGE_KEY, language); } catch { /* then it is only for this visit */ }
}

const VOICES_KEY = 'noetix-board-voices';
/** The voice chosen for each language, remembered on this device. */
export function getVoiceChoices(): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(VOICES_KEY) ?? '{}');
    return saved && typeof saved === 'object' ? (saved as Record<string, string>) : {};
  } catch { return {}; }
}
export function saveVoiceChoices(choices: Record<string, string>): void {
  try { localStorage.setItem(VOICES_KEY, JSON.stringify(choices)); } catch { /* then it is only for this visit */ }
}

/** A lesson that is kept (paid plans). */
export interface SavedLesson {
  id: string; contentId: string; title: string; style: BoardStyle; stepCount: number; createdAt: string;
  /** Still being made on the server right now. */
  drawing: boolean;
  sourceType: LibraryItem['source_type']; sourceTitle: string;
}
const readSavedLesson = (raw: Record<string, unknown>): SavedLesson => {
  const meta = readBoardMeta(raw);
  return {
    id: String(raw.id), contentId: String(raw.content_id), title: meta.title, style: meta.style, stepCount: num(raw.step_count),
    createdAt: String(raw.created_at), drawing: raw.drawing === true, sourceType: meta.sourceType, sourceTitle: meta.sourceTitle,
  };
};

export async function listLessons(contentId?: string): Promise<{ items: SavedLesson[]; keepsLessons: boolean }> {
  const q = contentId ? `?content_id=${encodeURIComponent(contentId)}` : '';
  const body = await call<{ items?: Record<string, unknown>[]; keeps_lessons?: boolean }>(`/whiteboard/lessons${q}`, {}, 'Could not load your whiteboards');
  const items = (body.items ?? []).map(readSavedLesson);
  return { items: contentId ? items.filter((item) => item.contentId === contentId) : items, keepsLessons: body.keeps_lessons === true };
}

export async function getLesson(id: string, signal?: AbortSignal): Promise<{ lesson: SavedLesson; meta: BoardMeta; steps: BoardStep[] }> {
  const raw = await call<Record<string, unknown>>(`/whiteboard/lessons/${encodeURIComponent(id)}`, { signal }, 'Could not open this whiteboard');
  const steps = (Array.isArray(raw.steps) ? raw.steps : []).map(readBoardStep).filter((s): s is BoardStep => s !== null);
  return { lesson: readSavedLesson(raw), meta: { ...readBoardMeta(raw), boardId: String(raw.id) }, steps };
}

export const deleteLesson = (id: string) => call<void>(`/whiteboard/lessons/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Could not delete this whiteboard');

export async function fetchWhiteboardAudio(
  input: { text: string; key: string; language: string; rate?: number; style?: BoardStyle; boardId?: string | null; voice?: string | null },
  signal?: AbortSignal,
): Promise<Blob> {
  const response = await fetch(`${apiBase()}/whiteboard/tts`, {
    method: 'POST',
    signal,
    headers: await headers(true),
    body: JSON.stringify({
      text: input.text.trim(),
      key: input.key,
      language: input.language || 'en',
      rate: input.rate ?? 1.0,
      ...(input.style ? { style: input.style } : {}),
      ...(input.boardId ? { board_id: input.boardId } : {}),
      ...(input.voice ? { voice: input.voice } : {}),
    }),
  });
  if (!response.ok) throw await parseError(response, 'Could not load voice audio');
  return response.blob();
}
