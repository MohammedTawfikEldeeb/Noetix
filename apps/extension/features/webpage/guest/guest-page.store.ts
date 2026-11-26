import { chromeStorage, type KeyValueStorage } from '../../../infrastructure/storage/chrome-storage';
import { InvalidMessageError, type RuntimeHandler } from '../../../infrastructure/messaging/runtime-messaging';
import { isNonEmptyString, isRecord, isString } from '../../../shared/utils/guards';
import { createSerialQueue } from '../../../shared/utils/serial-queue';
import { isHighlight, isNote } from '../../content/cache/content-cache.guards';
import { isHighlightColor, isSameHighlightTarget, toHighlight } from '../../highlights/utils/highlight.utils';
import { GUEST_PAGE_MESSAGES, guestPageStorageKey, type GuestPage, type GuestPageMutation } from './guest-page.types';

function isMutation(value: unknown): value is GuestPageMutation {
  if (!isRecord(value)) return false;
  switch (value.op) {
    case 'addHighlight': return isHighlight(value.highlight);
    case 'setHighlightColor': return isNonEmptyString(value.highlightId) && isHighlightColor(value.color);
    case 'removeHighlight': return isNonEmptyString(value.highlightId);
    case 'addNote': return isNote(value.note);
    case 'updateNote': return isNonEmptyString(value.noteId) && isString(value.body);
    case 'removeNote': return isNonEmptyString(value.noteId);
    case 'putSummary': return (value.selectedText === null || isString(value.selectedText)) && isNonEmptyString(value.text);
    default: return false;
  }
}

function normalize(raw: unknown, fallback: { url: string; title: string }): GuestPage {
  const page = isRecord(raw) ? raw : {};
  return {
    url: isString(page.url) ? page.url : fallback.url,
    title: isString(page.title) ? page.title : fallback.title,
    highlights: Array.isArray(page.highlights)
      ? page.highlights.filter((row): row is { id: string; selected_text: string } => isRecord(row) && isString(row.id) && isString(row.selected_text)).map(toHighlight)
      : [],
    notes: Array.isArray(page.notes) ? page.notes.filter(isNote) : [],
    ...(isNonEmptyString(page.summary) ? { summary: page.summary } : {}),
    ...(Array.isArray(page.selectionSummaries) ? {
      selectionSummaries: page.selectionSummaries.filter((row): row is { id: string; selected_text: string; text: string } =>
        isRecord(row) && isString(row.id) && isString(row.selected_text) && isString(row.text)),
    } : {}),
  };
}

export function applyGuestMutation(page: GuestPage, mutation: GuestPageMutation): GuestPage {
  switch (mutation.op) {
    case 'addHighlight': {
      const existing = page.highlights.find((item) =>
        isSameHighlightTarget(item, mutation.highlight.selected_text, mutation.highlight.anchor_data));
      if (existing) {
        return {
          ...page,
          highlights: page.highlights.map((item) => (item.id === existing.id ? { ...item, color: mutation.highlight.color } : item)),
        };
      }
      return { ...page, highlights: [...page.highlights, mutation.highlight] };
    }
    case 'setHighlightColor': return { ...page, highlights: page.highlights.map((item) => item.id === mutation.highlightId ? { ...item, color: mutation.color } : item) };
    case 'removeHighlight': return { ...page, highlights: page.highlights.filter((item) => item.id !== mutation.highlightId) };
    case 'addNote': return { ...page, notes: [mutation.note, ...page.notes] };
    case 'updateNote': return { ...page, notes: page.notes.map((note) => note.id === mutation.noteId ? { ...note, body: mutation.body } : note) };
    case 'removeNote': return { ...page, notes: page.notes.filter((note) => note.id !== mutation.noteId) };
    case 'putSummary': {
      const selected = mutation.selectedText;
      if (selected === null) return { ...page, summary: mutation.text };
      const others = (page.selectionSummaries ?? []).filter((row) => row.selected_text !== selected);
      return { ...page, selectionSummaries: [...others, { id: `local-summary-${others.length}-${selected.length}`, selected_text: selected, text: mutation.text }] };
    }
  }
}

/**
 * Background-only store for guest webpage data. Mutations are serialized so
 * two side panels (one per window) cannot overwrite each other's edits.
 */
export class GuestPageStore {
  private readonly run = createSerialQueue();

  constructor(private readonly storage: KeyValueStorage = chromeStorage) {}

  async read(pageId: string): Promise<GuestPage | null> {
    const key = guestPageStorageKey(pageId);
    const stored = await this.storage.get<Record<string, unknown>>(key);
    return key in stored ? normalize(stored[key], { url: '', title: '' }) : null;
  }

  mutate(pageId: string, meta: { url: string; title: string }, mutation: GuestPageMutation): Promise<GuestPage> {
    return this.run(async () => {
      const key = guestPageStorageKey(pageId);
      const stored = await this.storage.get<Record<string, unknown>>(key);
      const next = applyGuestMutation(normalize(stored[key], meta), mutation);
      await this.storage.set({ [key]: { ...next, url: next.url || meta.url, title: next.title || meta.title } });
      return next;
    });
  }

  handlers(): Record<string, RuntimeHandler> {
    return {
      [GUEST_PAGE_MESSAGES.read]: async (payload) => {
        if (!isRecord(payload) || !isNonEmptyString(payload.pageId)) throw new InvalidMessageError('Guest page read needs a pageId.');
        return this.read(payload.pageId);
      },
      [GUEST_PAGE_MESSAGES.mutate]: async (payload) => {
        if (!isRecord(payload) || !isNonEmptyString(payload.pageId) || !isString(payload.url) || !isString(payload.title) || !isMutation(payload.mutation)) {
          throw new InvalidMessageError('Invalid guest page mutation.');
        }
        return this.mutate(payload.pageId, { url: payload.url, title: payload.title }, payload.mutation);
      },
    };
  }
}
