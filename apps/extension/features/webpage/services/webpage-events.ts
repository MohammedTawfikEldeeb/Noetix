import { canonicalUrl } from '../../../shared/utils/url';
import type { HighlightColor, TextAnchor } from '../../highlights/types/highlight.types';

/** A selection toolbar action from the page agent ("highlight", "summary", "note", "chat"). */
export type WebSelectionAction = {
  url?: string;
  action?: string;
  selectedText?: string;
  anchorData?: TextAnchor;
  color?: HighlightColor;
  actionId?: string;
};

const PENDING_KEY = 'pendingWebSelection';

/**
 * Subscribes the webpage panel to page-agent events relayed by the background:
 * selection actions (also parked in session storage while the panel opens),
 * site-access grants and denials.
 */
export function subscribeWebpageEvents(pageUrl: string, handlers: {
  onSelectionAction: (action: WebSelectionAction) => void;
  onActivated: (url?: string) => void;
  onPermissionDenied: (url?: string) => void;
}): () => void {
  const normalizedPageUrl = (() => { try { return canonicalUrl(pageUrl); } catch { return pageUrl; } })();
  const matchesPage = (rawUrl?: string) => {
    if (!rawUrl) return false;
    try { return canonicalUrl(rawUrl) === normalizedPageUrl; } catch { return rawUrl === pageUrl; }
  };
  const takePending = (pending: WebSelectionAction | undefined) => {
    if (!matchesPage(pending?.url)) return;
    handlers.onSelectionAction(pending!);
    void chrome.storage.session.remove(PENDING_KEY);
  };
  const onMessage = (message: WebSelectionAction & { type?: string }) => {
    if (message?.type === 'NOETIX_WEBPAGE_ACTION') handlers.onSelectionAction(message);
    if (message?.type === 'NOETIX_PAGE_ACTIVATED') handlers.onActivated(message.url);
    if (message?.type === 'NOETIX_PAGE_PERMISSION_DENIED') handlers.onPermissionDenied(message.url);
  };
  const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'session' && changes[PENDING_KEY]?.newValue) takePending(changes[PENDING_KEY].newValue as WebSelectionAction);
  };
  chrome.runtime.onMessage.addListener(onMessage);
  chrome.storage.onChanged.addListener(onStorage);
  void chrome.storage.session.get(PENDING_KEY).then((stored) => takePending(stored[PENDING_KEY] as WebSelectionAction | undefined));
  return () => {
    chrome.runtime.onMessage.removeListener(onMessage);
    chrome.storage.onChanged.removeListener(onStorage);
  };
}
