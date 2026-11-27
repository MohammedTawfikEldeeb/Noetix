import { canonicalUrl, isPdfUrl } from '../../../shared/utils/url';
import { HIGHLIGHT_COLORS } from '../../highlights/types/highlight.types';
import { isHighlightColor } from '../../highlights/utils/highlight.utils';

/**
 * Highlighting inside Chrome's PDF viewer. The viewer exposes no DOM, so there is no
 * selection toolbar and nothing can be painted on the page; the browser's right-click menu
 * is the one place that hands an extension the selected text. Runs in the background.
 */

const PARENT_ID = 'noetix-pdf';
const HIGHLIGHT_ID = `${PARENT_ID}-highlight`;
const COLOR_PREFIX = `${HIGHLIGHT_ID}:`;
const ACTION_PREFIX = `${PARENT_ID}-action:`;
/** The same actions as the selection toolbar on a webpage and in the Noetix reader. */
const ACTIONS = { summary: 'Summarize', note: 'Note', chat: 'Ask' } as const;
/** Sent by the PDF panel, so PDFs served without a `.pdf` URL get the menu too. */
export const PDF_OPEN_MESSAGE = 'NOETIX_PDF_OPEN';

export function registerPdfHighlightMenu(onPick: (tab: chrome.tabs.Tab & { id: number; url: string }) => void): void {
  if (!chrome.contextMenus) return;
  const knownPdfUrls = new Set<string>();
  const isPdfTab = (url?: string) => Boolean(url) && (isPdfUrl(url) || knownPdfUrls.has(canonicalUrl(url!)));
  const show = (visible: boolean) => chrome.contextMenus.update(PARENT_ID, { visible }, () => void chrome.runtime.lastError);
  const refresh = () => {
    void chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => show(isPdfTab(tab?.url))).catch(() => undefined);
  };

  const create = () => chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: PARENT_ID, title: 'Noetix', contexts: ['selection'], visible: false });
    chrome.contextMenus.create({ id: HIGHLIGHT_ID, parentId: PARENT_ID, title: 'Highlight', contexts: ['selection'] });
    for (const color of HIGHLIGHT_COLORS) {
      chrome.contextMenus.create({ id: `${COLOR_PREFIX}${color}`, parentId: HIGHLIGHT_ID, title: color[0]!.toUpperCase() + color.slice(1), contexts: ['selection'] });
    }
    for (const [action, title] of Object.entries(ACTIONS)) {
      chrome.contextMenus.create({ id: `${ACTION_PREFIX}${action}`, parentId: PARENT_ID, title, contexts: ['selection'] });
    }
    refresh();
  });
  chrome.runtime.onInstalled.addListener(create);
  chrome.runtime.onStartup.addListener(create);

  chrome.tabs.onActivated.addListener(refresh);
  chrome.tabs.onUpdated.addListener((_id, change, tab) => { if (tab.active && (change.url || change.status === 'complete')) refresh(); });
  chrome.windows?.onFocusChanged.addListener(refresh);
  chrome.runtime.onMessage.addListener((message: { type?: string; url?: string }) => {
    if (message?.type !== PDF_OPEN_MESSAGE || typeof message.url !== 'string') return false;
    knownPdfUrls.add(canonicalUrl(message.url));
    refresh();
    return false;
  });

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    const menuId = String(info.menuItemId);
    const picked = menuId.startsWith(COLOR_PREFIX) ? menuId.slice(COLOR_PREFIX.length) : null;
    const action = picked ? 'highlight' : menuId.startsWith(ACTION_PREFIX) ? menuId.slice(ACTION_PREFIX.length) : null;
    const color = isHighlightColor(picked) ? picked : null;
    const selectedText = info.selectionText?.trim().slice(0, 20_000);
    if (!action || (action === 'highlight' && !color) || !selectedText || tab?.id === undefined || !tab.url) return;
    const target = tab as chrome.tabs.Tab & { id: number; url: string };
    // sidePanel.open() must run synchronously inside the user gesture.
    const opening = chrome.sidePanel.open({ tabId: target.id });
    onPick(target);
    const pendingWebSelection = {
      url: target.url, action, selectedText, color,
      actionId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    };
    // Parked in storage for a panel that is still opening, and sent to one already open.
    void Promise.all([opening, chrome.storage.session.set({ pendingWebSelection })])
      .then(() => chrome.runtime.sendMessage({ type: 'NOETIX_WEBPAGE_ACTION', ...pendingWebSelection }))
      .catch(() => undefined);
  });
}
