import { getActiveTabId } from '../../../shared/utils/tabs';
import { canonicalUrl } from '../../../shared/utils/url';
import type { Highlight } from '../../highlights/types/highlight.types';

/**
 * What the side panel and the Noetix PDF reader say to each other. Both are extension
 * pages: the panel owns the saved data (it has the session), the reader draws it.
 */

/** Panel → reader: scroll to a cited page. */
export const READER_GOTO_MESSAGE = 'NOETIX_READER_GOTO';

export type PublishedHighlights = {
  items: Pick<Highlight, 'id' | 'selected_text' | 'color' | 'anchor_data'>[];
  /** Makes every publish a change, so the reader also drops what was refused. */
  at: number;
};

export const highlightsKey = (src: string) => `pdfHighlights:${canonicalUrl(src)}`;
export const selectionKey = (src: string) => `pdfSelection:${canonicalUrl(src)}`;

/** Reader → panel: what is selected now, for a note being written. */
export function publishSelection(src: string, text: string): Promise<void> {
  return chrome.storage.session.set({ [selectionKey(src)]: { text, at: Date.now() } });
}

/**
 * Follows the text selected in the reader: what is selected now, then each new selection.
 * Returns the unsubscribe function. Chrome's own viewer reports nothing.
 */
export function followReaderSelection(src: string, onSelection: (text: string) => void): () => void {
  const key = selectionKey(src);
  let active = true;
  const apply = (value: unknown) => {
    const text = (value as { text?: string } | undefined)?.text;
    if (active && text) onSelection(text);
  };
  const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'session' && changes[key]) apply(changes[key].newValue);
  };
  chrome.storage.onChanged.addListener(onStorage);
  void chrome.storage.session.get(key).then((stored) => apply(stored[key])).catch(() => undefined);
  return () => {
    active = false;
    chrome.storage.onChanged.removeListener(onStorage);
  };
}

/** The Noetix Reader Upload Hub & local library address. */
export function readerHomeUrl(): string {
  const url = new URL(chrome.runtime.getURL('/' as never));
  url.pathname = '/reader.html';
  return url.toString();
}

/** Opens the Noetix Reader Upload Hub in a new tab or navigates the current tab there. */
export async function openReaderHome(inNewTab = true): Promise<void> {
  const url = readerHomeUrl();
  if (inNewTab) {
    await chrome.tabs.create({ url });
    return;
  }
  const tabId = await getActiveTabId();
  if (tabId !== undefined) {
    await chrome.tabs.update(tabId, { url });
  } else {
    await chrome.tabs.create({ url });
  }
}

/** The reader's address for a PDF. */
export function readerUrl(src: string, page?: number): string {
  const url = new URL(chrome.runtime.getURL('/' as never));
  url.pathname = '/reader.html';
  url.searchParams.set('src', src.replace(/#.*$/, ''));
  if (page) url.hash = `page=${page}`;
  return url.toString();
}

export function publishHighlights(src: string, highlights: readonly Highlight[]): Promise<void> {
  const value: PublishedHighlights = {
    items: highlights.map(({ id, selected_text, color, anchor_data }) => ({ id, selected_text, color, anchor_data })),
    at: Date.now() + Math.random(),
  };
  return chrome.storage.session.set({ [highlightsKey(src)]: value });
}
