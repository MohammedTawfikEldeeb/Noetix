import { normalizeDeck, normalizeSlide, type Deck, type DeckLength, type Slide, type ThemeId } from '@noetix/slides';
import { ApiRequestError, readApiError, readJson } from '../../../infrastructure/api/api-errors';
import { readSseStream } from '../../../infrastructure/api/sse';
import { authenticatedFetch } from '../../auth/services/auth.service';

/** A deck as the backend stores it. `deck` is the shared shape packages/slides renders. */
export interface SavedDeck {
  id: string;
  contentId: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  rewritesLeft: number;
  sourceType: SlideSourceKind;
  sourceId: string;
  sourceUrl: string;
  slideCount: number;
  deck: Deck;
}

export type SlideSourceKind = 'youtube' | 'webpage' | 'pdf';

/** What a deck is made from: a YouTube video by its URL, anything else by its library id. */
export type DeckSource = { sourceUrl: string; contentId?: undefined } | { contentId: string; sourceUrl?: undefined };

export type DeckStreamEvent =
  | { type: 'stage'; message: string }
  | { type: 'reset' }
  | { type: 'meta'; deck: Deck }
  | { type: 'slide'; index: number; slide: Slide };

const text = (value: unknown, fallback = '') => typeof value === 'string' ? value : fallback;
const num = (value: unknown, fallback = 0) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;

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
    sourceType: value.source_type === 'webpage' || value.source_type === 'pdf' ? value.source_type : 'youtube',
    sourceId: text(value.source_id),
    sourceUrl: text(value.source_url),
    slideCount: num(value.slide_count, deck.slides.length),
    deck,
  };
}

/**
 * POST /decks/stream — makes a deck from a library video, page or PDF. Slides arrive one by one
 * through `onEvent` while the model writes the rest; resolves with the saved deck. The server
 * picks the model itself, so the user's model choice is not sent.
 */
export async function streamDeck(
  apiBase: string,
  input: DeckSource & { theme?: ThemeId; length?: DeckLength; language?: string | null },
  onEvent: (event: DeckStreamEvent) => void,
): Promise<SavedDeck> {
  const response = await authenticatedFetch(apiBase, '/decks/stream', {
    method: 'POST',
    body: JSON.stringify({ source_url: input.sourceUrl, content_id: input.contentId, theme: input.theme, length: input.length, language: input.language ?? undefined }),
  });
  // Assigned inside the callback, so not narrowed to null here.
  let saved = null as SavedDeck | null;
  await readSseStream(response, (event) => {
    if (event.type === 'stage' && typeof event.message === 'string') onEvent({ type: 'stage', message: event.message });
    else if (event.type === 'reset') onEvent({ type: 'reset' });
    else if (event.type === 'meta') onEvent({ type: 'meta', deck: normalizeDeck({ ...event, slides: [] }) });
    else if (event.type === 'slide') {
      const slide = normalizeSlide(event.slide);
      if (slide) onEvent({ type: 'slide', index: num(event.index), slide });
    } else if (event.type === 'deck') saved = readSavedDeck(event);
  }, 'Could not make slides');
  if (!saved) throw new Error('The slides stopped before they were finished. Please try again.');
  return saved;
}

/** GET /decks — one item's decks (by YouTube video id or library id), newest edit first, each with its cover only. */
export async function listDecks(apiBase: string, query: { videoId: string } | { contentId: string }): Promise<SavedDeck[]> {
  const search = 'videoId' in query ? `video_id=${encodeURIComponent(query.videoId)}` : `content_id=${encodeURIComponent(query.contentId)}`;
  const response = await authenticatedFetch(apiBase, `/decks?${search}`);
  const body = await readJson<{ items?: unknown[] }>(response, 'Could not load your slides');
  return (body.items ?? []).map(readSavedDeck);
}

/** GET /decks/{id} — the whole deck. */
export async function getDeck(apiBase: string, deckId: string): Promise<SavedDeck> {
  const response = await authenticatedFetch(apiBase, `/decks/${encodeURIComponent(deckId)}`);
  return readSavedDeck(await readJson<unknown>(response, 'Could not open these slides'));
}

/**
 * PATCH /decks/{id} with a new theme. Changing the style is free. A deck edited elsewhere in
 * the meantime (409) gets the theme on top of its latest revision.
 */
export async function setDeckTheme(apiBase: string, saved: SavedDeck, theme: ThemeId): Promise<SavedDeck> {
  const send = (revision: number) => authenticatedFetch(apiBase, `/decks/${encodeURIComponent(saved.id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ base_revision: revision, theme }),
  });
  let response = await send(saved.revision);
  if (response.status === 409) {
    const body = await response.json().catch(() => null) as { deck?: unknown } | null;
    response = await send(body?.deck ? readSavedDeck(body.deck).revision : saved.revision);
  }
  return readSavedDeck(await readJson<unknown>(response, 'Could not change the style'));
}

/** DELETE /decks/{id}. */
export async function deleteDeck(apiBase: string, deckId: string): Promise<void> {
  const response = await authenticatedFetch(apiBase, `/decks/${encodeURIComponent(deckId)}`, { method: 'DELETE' });
  if (!response.ok && response.status !== 404) throw await readApiError(response, 'Could not delete these slides');
}

export const isDeckLimit = (error: unknown) => error instanceof ApiRequestError && error.status === 409;
