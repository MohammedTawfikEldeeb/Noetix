import { ContentCacheCoordinator } from '../features/content/cache/content-cache.coordinator';
import { attachExtensionErrorHandlers } from '../shared/observability/sentry';
import type { PageHighlightsResponse } from '../features/content/cache/content-cache.messages';
import { exchangeSignInCode, needsWebsiteSession, storePendingAuthSession } from '../features/auth/session/auth-handoff';
import { returnToOriginTab } from '../features/auth/services/web-app';
import { isHighlightColor, normalizeAnchor } from '../features/highlights/utils/highlight.utils';
import {
  DEFAULT_PREFERENCES,
  normalizePreferences,
  readPreferencesSnapshot,
  writeNotionSnapshot,
  writePreferencesSnapshot,
} from '../features/preferences/services/preferences.storage';
import type { NotionConnectionInfo } from '../features/preferences/types/preferences.types';
import { registerPdfHighlightMenu } from '../features/pdf/services/pdf-menu';
import { videoHighlightHandlers } from '../features/video/services/video-highlights.background';
import { injectYouTubeScript } from '../features/video/services/youtube-player.client';
import { createRuntimeRouter } from '../infrastructure/messaging/runtime-messaging';
import { isRecord } from '../shared/utils/guards';
import { openSidePanel, panelPageKey, rememberPanelPage } from '../shared/utils/side-panel';
import { sha256 } from '../shared/utils/text';
import { canonicalUrl, isPdfUrl, isReaderTab, isWebPage, readerSource, youtubeVideoId } from '../shared/utils/url';

const USER_ID = /^[0-9a-f-]{36}$/i;
const newActionId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Identity of what the panel is showing: a YouTube video, or a canonical URL (no hash/tracking params). */
const viewKey = (raw: string) => {
  const videoId = youtubeVideoId(raw);
  // Switching a PDF between Chrome's viewer and the Noetix reader is the same view.
  return videoId ? `youtube:${videoId}` : canonicalUrl(readerSource(raw) ?? raw);
};
const isSameView = (a?: string, b?: string) =>
  Boolean(a && b) && ((isReaderTab(a) && isReaderTab(b)) || viewKey(a!) === viewKey(b!));

/** Closes a tab's panel when that tab navigates to a different page, so it only stays open on explicit request. */
async function closePanelIfNavigated(tabId: number, newUrl: string) {
  const key = panelPageKey(tabId);
  const { [key]: openedFor } = await chrome.storage.session.get(key);
  if (typeof openedFor !== 'string' || isSameView(openedFor, newUrl)) return;
  await chrome.storage.session.remove(key);
  // Firefox has one sidebar per window, which follows the tab in front instead of closing.
  if (import.meta.env.FIREFOX) return;
  // Disabling closes this tab's panel only; opening it again re-enables it.
  await chrome.sidePanel.setOptions({ tabId, enabled: false }).catch(() => undefined);
}

export default defineBackground(() => {
  attachExtensionErrorHandlers('background');
  // Single writers for shared local data (see each class for guarantees).
  const contentCache = new ContentCacheCoordinator();

  const allowedOrigins = new Set(
    ((import.meta.env.VITE_NOETIX_WEB_ORIGINS as string | undefined) || (import.meta.env.VITE_NOETIX_WEB_URL as string | undefined) || '')
      .split(',').map((value) => value.trim()).filter(Boolean).map((value) => new URL(value).origin),
  );

  const isNoetixWebApp = (rawUrl?: string): boolean => {
    try {
      const url = new URL(rawUrl || '');
      // Only the configured website origins (.env.development / .env.production) are trusted.
      return allowedOrigins.has(url.origin);
    } catch {
      return false;
    }
  };

  /** Highlights to repaint on page load, from the signed-in user's local mirror. */
  const getHighlightsForUrl = async (rawUrl: string): Promise<PageHighlightsResponse> => {
    const pageId = await sha256(canonicalUrl(rawUrl));
    return { ok: true, highlights: await contentCache.findPageHighlights(pageId) };
  };

  // No window-wide panel: only the tabs it was opened on show one (Chrome; Firefox has no side panel API).
  if (!import.meta.env.FIREFOX) void chrome.sidePanel.setOptions({ enabled: false }).catch(() => undefined);

  // Typed `{ type, payload }` requests: cache operations, and highlights from the YouTube overlay.
  chrome.runtime.onMessage.addListener(createRuntimeRouter({ ...contentCache.handlers(), ...videoHighlightHandlers(contentCache) }));

  /**
   * Messages from the Noetix website. Chrome delivers them through `externally_connectable`;
   * Firefox has no such channel, so its website-bridge content script relays them.
   */
  const handleWebsiteMessage = (
    message: unknown,
    senderUrl: string | undefined,
    senderTabId: number | undefined,
    sendResponse: (response: unknown) => void,
  ): boolean => {
    let senderOrigin = '';
    try { senderOrigin = new URL(senderUrl || '').origin; } catch { /* Unparseable sender URLs are rejected below. */ }
    if (!allowedOrigins.has(senderOrigin) || !isRecord(message)) return false;

    if (message.type === 'NOETIX_PREFERENCES_UPDATED') {
      const userId = message.userId;
      if (typeof userId !== 'string' || !USER_ID.test(userId)) return false;
      // The website has already saved these to the backend; mirror them locally.
      void readPreferencesSnapshot(userId)
        .then((snapshot) => writePreferencesSnapshot(userId, normalizePreferences(message.preferences, snapshot?.preferences ?? DEFAULT_PREFERENCES)))
        .then(() => sendResponse({ ok: true }))
        .catch((error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
      return true;
    }

    if (message.type === 'NOETIX_NOTION_STATUS_CHANGED') {
      const userId = message.userId;
      if (typeof userId !== 'string' || !USER_ID.test(userId) || !isRecord(message.notion)) return false;
      const shouldReturn = message.returnToOrigin === true;
      // The website has already saved this to the backend; mirror it locally.
      void writeNotionSnapshot(userId, message.notion as unknown as NotionConnectionInfo).then(() => {
        void chrome.runtime.sendMessage({ type: 'NOETIX_NOTION_STATUS_CHANGED', userId, notion: message.notion }).catch(() => undefined);
        sendResponse({ ok: true });
        if (shouldReturn) void returnToOriginTab(senderTabId);
      }).catch((error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
      return true;
    }

    // The website asks whether it should connect the extension to its signed-in account.
    if (message.type === 'NOETIX_AUTH_STATUS') {
      const webSignedInAt = typeof message.signedInAt === 'number' ? message.signedInAt : 0;
      void needsWebsiteSession(webSignedInAt)
        .then((needsSession) => sendResponse({ ok: true, needsSession }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }

    if (message.type === 'NOETIX_AUTH_SUCCESS') {
      const { tokenHash, destination, contentType } = message;
      if (typeof tokenHash !== 'string' || !tokenHash) return false;
      const shouldReturn = message.returnToOrigin === true;
      void exchangeSignInCode(tokenHash)
        .then((tokens) => storePendingAuthSession({
          ...tokens,
          destination: typeof destination === 'string' ? destination : null,
          contentType: typeof contentType === 'string' ? contentType : null,
        }))
        .then(() => {
          sendResponse({ ok: true });
          if (shouldReturn) void returnToOriginTab(senderTabId);
        })
        .catch((error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
      return true;
    }
    return false;
  };

  chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) =>
    handleWebsiteMessage(message, sender.url, sender.tab?.id, sendResponse));

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Only the top frame of a website tab, through Noetix's own bridge content script.
    if (!import.meta.env.FIREFOX || !isRecord(message) || message.type !== 'NOETIX_WEBSITE_MESSAGE' || sender.frameId !== 0) return false;
    return handleWebsiteMessage(message.message, sender.url, sender.tab?.id, sendResponse);
  });

  // Messages from content scripts (page agent, YouTube toolbar).
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!isRecord(message)) return false;

    if (message.type === 'NOETIX_GET_PAGE_HIGHLIGHTS' && typeof message.url === 'string') {
      void getHighlightsForUrl(message.url).then(sendResponse).catch((error: unknown) => {
        console.warn('[Noetix] Could not read page highlights:', error);
        sendResponse({ ok: false, highlights: [] } satisfies PageHighlightsResponse);
      });
      return true;
    }

    // The side panel announces itself on mount, however it was opened (toolbar,
    // Chrome's side panel menu, YouTube toolbar, selection action). We remember
    // its tab's page so a later navigation closes it.
    if (message.type === 'NOETIX_PANEL_OPENED') {
      const { tabId } = message;
      if (typeof tabId === 'number') {
        void chrome.tabs.get(tabId)
          .then((tab) => tab.url ? rememberPanelPage(tabId, tab.url) : undefined)
          .catch(() => undefined);
      }
      return false;
    }

    if (message.type === 'NOETIX_WEBPAGE_NAVIGATED' && sender.tab?.id !== undefined && typeof message.url === 'string') {
      void closePanelIfNavigated(sender.tab.id, message.url);
      return false;
    }

    if (message.type === 'NOETIX_WEBPAGE_ACTION') {
      if (sender.tab?.id === undefined || typeof message.selectedText !== 'string') return false;
      let pageUrl: URL;
      let tabUrl: URL;
      try { pageUrl = new URL(sender.url || sender.tab.url || ''); tabUrl = new URL(sender.tab.url || ''); } catch { return false; }
      if (!['http:', 'https:'].includes(pageUrl.protocol) || pageUrl.origin !== tabUrl.origin) return false;
      // The Noetix web app has its own built-in PDF reader and selection toolbar.
      if (isNoetixWebApp(pageUrl.href)) return false;
      const action = message.action;
      if (typeof action !== 'string' || !['highlight', 'summary', 'note', 'chat'].includes(action)) return false;
      const pendingWebSelection = {
        url: pageUrl.toString(),
        action,
        selectedText: message.selectedText.slice(0, 20_000),
        anchorData: normalizeAnchor(message.anchorData) ?? { exact: '', prefix: '', suffix: '' },
        color: isHighlightColor(message.color) ? message.color : null,
        actionId: newActionId(),
        tabId: sender.tab.id,
      };
      // sidePanel.open() must run synchronously inside the user gesture.
      const opening = openSidePanel(sender.tab.id, sender.tab.url);
      const storing = chrome.storage.session.set({ pendingWebSelection });
      void Promise.all([opening, storing]).then(() => {
        void chrome.runtime.sendMessage({ type: 'NOETIX_WEBPAGE_ACTION', ...pendingWebSelection }).catch(() => undefined);
        sendResponse({ ok: true });
      }).catch((error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : 'Could not open Noetix.' }));
      return true;
    }

    if (message.type !== 'NOETIX_OPEN_PAGE_ACTION') return false;
    const action = message.action;
    if (typeof action !== 'string' || !['Summary', 'Transcript', 'Chat', 'Notes', 'Slides'].includes(action) || sender.tab?.id === undefined) return false;
    let pageUrl: URL;
    try { pageUrl = new URL(sender.tab.url || ''); } catch { return false; }
    if (pageUrl.hostname !== 'www.youtube.com' || !pageUrl.pathname.startsWith('/watch')) return false;

    const pendingSource = {
      url: pageUrl.toString(),
      title: sender.tab.title || 'YouTube video',
      action,
      timestamp: typeof message.seconds === 'number' && Number.isFinite(message.seconds) ? Math.max(0, message.seconds) : null,
      noteMode: message.noteMode === 'manual' ? 'manual' : message.noteMode === 'ai' ? 'ai' : null,
      instruction: typeof message.instruction === 'string' ? message.instruction.slice(0, 500) : '',
      body: typeof message.body === 'string' ? message.body.slice(0, 4_000) : '',
      actionId: newActionId(),
      tabId: sender.tab.id,
    };
    // Call open immediately in this user-gesture response. Awaiting storage first
    // drops Chrome's transient activation and causes sidePanel.open() to reject.
    const opening = openSidePanel(sender.tab.id, sender.tab.url);
    const storing = chrome.storage.session.set({ pendingSource });
    void Promise.all([opening, storing]).then(() => {
      void chrome.runtime.sendMessage({ type: 'NOETIX_PAGE_ACTION', pendingSource }).catch(() => undefined);
      sendResponse({ ok: true });
    }).catch((error: unknown) => {
      sendResponse({ ok: false, error: error instanceof Error ? error.message : 'Could not open Noetix.' });
    });
    return true;
  });

  registerPdfHighlightMenu();

  chrome.runtime.onInstalled.addListener(() => {
    if (!import.meta.env.FIREFOX) void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
    // Migrates legacy caches and removes orphaned cache keys once per install/update.
    void contentCache.maintenance().catch((error: unknown) => console.warn('[Noetix] Cache maintenance failed:', error));
    // YouTube tabs that are already open get a working toolbar without being reloaded.
    void chrome.tabs.query({ url: 'https://www.youtube.com/*' })
      .then((tabs) => Promise.allSettled(tabs.flatMap((tab) => tab.id === undefined ? [] : [injectYouTubeScript(tab.id)])))
      .catch(() => undefined);
  });

  chrome.action.onClicked.addListener((tab) => {
    if (tab.id === undefined) return;
    let pagePermission: Promise<boolean> | undefined;
    let pageUrl: URL | undefined;
    let openedFor: string | undefined;
    if (typeof tab.url === 'string') {
      try {
        const url = new URL(tab.url);
        const youtube = url.hostname === 'youtube.com' || url.hostname.endsWith('.youtube.com') || url.hostname === 'youtu.be';
        if (isReaderTab(url.href)) {
          openedFor = url.href;
        } else if (url.protocol === 'http:' || url.protocol === 'https:' || (url.protocol === 'file:' && isPdfUrl(url.href))) {
          openedFor = url.href;
          if (!youtube && !isNoetixWebApp(url.href)) {
            pageUrl = url;
            // A local PDF is read through file:///*; Chrome's "Allow access to file URLs" switch gates it too.
            pagePermission = chrome.permissions.request({ origins: [url.protocol === 'file:' ? 'file:///*' : `${url.origin}/*`] });
          }
        } else void chrome.storage.session.remove(panelPageKey(tab.id));
      } catch { /* Restricted browser pages do not receive page access. */ }
    }
    void openSidePanel(tab.id, openedFor).catch(() => undefined);
    if (pagePermission && pageUrl) {
      const activatedUrl = pageUrl.href;
      void pagePermission.then(async (granted) => {
        if (!granted) {
          void chrome.runtime.sendMessage({ type: 'NOETIX_PAGE_PERMISSION_DENIED', url: activatedUrl, tabId: tab.id }).catch(() => undefined);
          return;
        }
        // Chrome's PDF viewer has no page DOM for the agent; the panel reads the file itself.
        if (!isPdfUrl(activatedUrl)) await chrome.scripting.executeScript({ target: { tabId: tab.id! }, files: ['page-agent.js'] });
        void chrome.runtime.sendMessage({ type: 'NOETIX_PAGE_ACTIVATED', url: activatedUrl, tabId: tab.id }).catch(() => undefined);
      }).catch(() => undefined);
    }
    void chrome.storage.session.get('pendingSource').then(({ pendingSource }) => {
      if (pendingSource) return chrome.storage.session.set({ pendingSource: { ...pendingSource, autoProcess: true } });
      return undefined;
    });
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    void chrome.storage.session.remove(panelPageKey(tabId)).catch(() => undefined);
  });

  const injectPageAgentIfAllowed = async (tabId: number, rawUrl: string) => {
    if (isNoetixWebApp(rawUrl)) return;
    try {
      const url = new URL(rawUrl);
      if (await chrome.permissions.contains({ origins: [`${url.origin}/*`] })) {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['page-agent.js'] });
      }
    } catch { /* Tabs that closed or forbid scripting are skipped. */ }
  };

  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    // Any navigation (including to browser pages and YouTube SPA navigation) closes the panel.
    if (changeInfo.url) void closePanelIfNavigated(tabId, changeInfo.url);

    const tabUrl = tab.url || changeInfo.url;
    if (!tabUrl || !isWebPage(tabUrl) || isPdfUrl(tabUrl)) return;
    if (changeInfo.status === 'complete') void injectPageAgentIfAllowed(tabId, tabUrl);
  });

  void chrome.tabs.query({}).then(async (tabs) => {
    await Promise.allSettled(
      tabs
        .filter((tab): tab is chrome.tabs.Tab & { id: number; url: string } => tab.id !== undefined && Boolean(tab.url) && isWebPage(tab.url!) && !isPdfUrl(tab.url!))
        .map((tab) => injectPageAgentIfAllowed(tab.id, tab.url)),
    );
  }).catch(() => undefined);
});
