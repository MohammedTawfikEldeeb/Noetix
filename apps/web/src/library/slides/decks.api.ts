import { normalizeDeck, normalizeSlide, type Deck, type Slide } from '@noetix/slides';
import { getApiBase } from '../../api-base';
import { parseWebApiError } from '../../billing/billing-errors';

/** A deck as the backend stores it; `deck` is the shared shape packages/slides renders. */
export interface SavedDeck {
  id: string;
  contentId: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  rewritesLeft: number;
  sourceType: string;
  sourceId: string;
  sourceUrl: string;
  slideCount: number;
  deck: Deck;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const num = (value: unknown, fallback = 0) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export function readSavedDeck(raw: unknown): SavedDeck {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const deck = normalizeDeck(value.deck);
  return {
    id: text(value.id),
    contentId: text(value.content_id),
    revision: num(value.revision, 1),
    createdAt: text(value.created_at),
    updatedAt: text(value.updated_at),
    rewritesLeft: num(value.rewrites_left),
    sourceType: text(value.source_type) || 'youtube',
    sourceId: text(value.source_id),
    sourceUrl: text(value.source_url),
    slideCount: num(value.slide_count, deck.slides.length),
    deck,
  };
}

function request(token: string, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${getApiBase()}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });
}

async function json<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) throw await parseWebApiError(response, fallback);
  return (await response.json()) as T;
}

export async function listDecks(token: string, query: { videoId?: string; contentId?: string }): Promise<SavedDeck[]> {
  const search = new URLSearchParams();
  if (query.contentId) search.set('content_id', query.contentId);
  else if (query.videoId) search.set('video_id', query.videoId);
  const body = await json<{ items?: unknown[] }>(await request(token, `/decks?${search}`), 'Could not load your slides');
  return (body.items ?? []).map(readSavedDeck);
}

export async function getDeck(token: string, deckId: string): Promise<SavedDeck> {
  return readSavedDeck(await json<unknown>(await request(token, `/decks/${encodeURIComponent(deckId)}`), 'Could not open these slides'));
}

export type SaveResult = { ok: true; saved: SavedDeck } | { ok: false; conflict: SavedDeck };

/** PATCH /decks/{id}: the whole deck against the revision it was edited from. */
export async function saveDeck(token: string, deckId: string, baseRevision: number, deck: Deck, options: { keepalive?: boolean } = {}): Promise<SaveResult> {
  const response = await request(token, `/decks/${encodeURIComponent(deckId)}`, {
    method: 'PATCH',
    keepalive: options.keepalive,
    body: JSON.stringify({ base_revision: baseRevision, title: deck.title, theme: deck.theme, slides: deck.slides, labels: deck.labels }),
  });
  if (response.status === 409) {
    const body = (await response.json().catch(() => null)) as { deck?: unknown } | null;
    if (body?.deck) return { ok: false, conflict: readSavedDeck(body.deck) };
  }
  return { ok: true, saved: readSavedDeck(await json<unknown>(response, 'Could not save your slides')) };
}

export async function deleteDeck(token: string, deckId: string): Promise<void> {
  const response = await request(token, `/decks/${encodeURIComponent(deckId)}`, { method: 'DELETE' });
  if (!response.ok && response.status !== 404) throw await parseWebApiError(response, 'Could not delete these slides');
}

/** One slide rewritten by the AI. Not saved: the editor applies it as an undoable edit. */
export async function rewriteSlide(token: string, deckId: string, slide: Slide, instruction: string): Promise<{ slide: Slide; rewritesLeft: number }> {
  const response = await request(token, `/decks/${encodeURIComponent(deckId)}/slides/${encodeURIComponent(slide.id)}/rewrite`, {
    method: 'POST',
    body: JSON.stringify({ instruction: instruction.trim() || null, slide }),
  });
  const body = await json<{ slide?: unknown; rewrites_left?: unknown }>(response, 'Could not rewrite this slide');
  const rewritten = normalizeSlide(body.slide);
  if (!rewritten) throw new Error('The rewrite came back empty. Please try again.');
  return { slide: rewritten, rewritesLeft: num(body.rewrites_left) };
}

/** Where a timestamp chip goes: the moment in the YouTube video. */
/** Where a slide's timestamp chip goes: the YouTube moment. Pages and web pages have no link. */
export const sourceLink = (sourceType: string, sourceId: string) => (src: { t: number } | { p: number }) =>
  sourceType === 'youtube' && 't' in src ? `https://www.youtube.com/watch?v=${encodeURIComponent(sourceId)}&t=${src.t}s` : null;

/** The Library page of an item, and of one of its decks. */
export const itemPath = (sourceType: string, sourceId: string) => `/library/${sourceType}/${encodeURIComponent(sourceId)}`;
