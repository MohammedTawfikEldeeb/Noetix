import { isForThisPanel } from '../../../shared/utils/side-panel';
import type { PanelTab } from '../types/video.types';

/**
 * Actions requested from the YouTube page toolbar ("Summary", "Create note"…).
 * The background stores them in session storage (`pendingSource`) and also
 * broadcasts `NOETIX_PAGE_ACTION`, so a panel that is opening and a panel that
 * is already open both receive them. Each action is delivered once.
 */
export type PendingSource = {
  url?: string;
  title?: string;
  autoProcess?: boolean;
  action?: PanelTab | typeof SLIDES_ACTION;
  timestamp?: number | null;
  actionId?: string;
  noteMode?: 'ai' | 'manual' | null;
  instruction?: string;
  body?: string;
  tabId?: number;
};

const KEY = 'pendingSource';

export function subscribePendingSources(onSource: (source: PendingSource & { url: string }) => Promise<void> | void): () => void {
  let lastActionId = '';
  const consume = async (source: PendingSource | undefined) => {
    if (!source?.url || !isForThisPanel(source.tabId)) return;
    if (source.actionId && source.actionId === lastActionId) return;
    if (source.actionId) lastActionId = source.actionId;
    await onSource(source as PendingSource & { url: string });
    const current = await chrome.storage.session.get(KEY) as { pendingSource?: { actionId?: string } };
    if (!source.actionId || current.pendingSource?.actionId === source.actionId) await chrome.storage.session.remove(KEY);
  };

  void chrome.storage.session.get(KEY).then((stored) => consume(stored[KEY] as PendingSource | undefined));
  const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'session' && changes[KEY]?.newValue) void consume(changes[KEY].newValue as PendingSource);
  };
  const onMessage = (message: { type?: string; pendingSource?: PendingSource }) => {
    if (message?.type === 'NOETIX_PAGE_ACTION') void consume(message.pendingSource);
  };
  chrome.storage.onChanged.addListener(onStorage);
  chrome.runtime.onMessage.addListener(onMessage);
  return () => {
    chrome.storage.onChanged.removeListener(onStorage);
    chrome.runtime.onMessage.removeListener(onMessage);
  };
}

/** The toolbar's "Make slides" button: not a tab, it opens the slides sheet. */
export const SLIDES_ACTION = 'Slides';

export function normalizePanelAction(action: unknown): PanelTab | undefined {
  return action === 'Summary' || action === 'Transcript' || action === 'Highlights' || action === 'Chat' || action === 'Notes' ? action : undefined;
}
