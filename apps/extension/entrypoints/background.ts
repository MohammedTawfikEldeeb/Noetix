import { ContentCacheCoordinator } from '../features/content/cache/content-cache.coordinator';
import { attachExtensionErrorHandlers } from '../shared/observability/sentry';
import type { PageHighlightsResponse } from '../features/content/cache/content-cache.messages';
import { exchangeSignInCode, needsWebsiteSession, storePendingAuthSession } from '../features/auth/session/auth-handoff';
import { HANDOFF_RETURN_TAB_KEY, HANDOFF_RETURN_TTL_MS, type HandoffReturnTab, returnToOriginTab } from '../features/auth/services/web-app';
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
import { injectYouTubeScript } from '../features/video/services/youtube-player.client';
import { createRuntimeRouter } from '../infrastructure/messaging/runtime-messaging';
import { isRecord } from '../shared/utils/guards';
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

type OpenedFor = { tabId?: number; url?: string };
const OPENED_FOR_KEY = 'noetixActiveWebPage';

/** Closes the panel when its tab navigates to a different page, so it only stays open on explicit request. */
async function closePanelIfNavigated(tabId: number, windowId: number | undefined, newUrl: string) {
  const { [OPENED_FOR_KEY]: stored } = await chrome.storage.session.get(OPENED_FOR_KEY);
  const openedFor = stored as OpenedFor | undefined;
  if (!openedFor || openedFor.tabId !== tabId || isSameView(openedFor.url, newUrl)) return;
  await chrome.storage.session.remove(OPENED_FOR_KEY);
  if (windowId !== undefined) await chrome.sidePanel.close({ windowId }).catch(() => undefined);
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

  // Typed `{ type, payload }` requests from extension pages: cache operations.
  chrome.runtime.onMessage.addListener(createRuntimeRouter(contentCache.handlers()));

  // Messages from the Noetix website (origin-checked against `externally_connectable`).
  chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
    let senderOrigin = '';
    try { senderOrigin = new URL(sender.url || '').origin; } catch { /* Unparseable sender URLs are rejected below. */ }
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
        if (shouldReturn) void returnToOriginTab(sender.tab?.id);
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
          if (shouldReturn) void returnToOriginTab(sender.tab?.id);
        })
        .catch((error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
      return true;
    }
    return false;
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
    // the tab so a later navigation closes it.
    if (message.type === 'NOETIX_PANEL_OPENED') {
      void chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => {
        if (tab?.id !== undefined && tab.url) {
          return chrome.storage.session.set({ [OPENED_FOR_KEY]: { tabId: tab.id, url: tab.url } satisfies OpenedFor });
        }
        return undefined;
      }).catch(() => undefined);
      return false;
    }

    if (message.type === 'NOETIX_WEBPAGE_NAVIGATED' && sender.tab?.id !== undefined && typeof message.url === 'string') {
      void closePanelIfNavigated(sender.tab.id, sender.tab.windowId, message.url);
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
      };
      // sidePanel.open() must run synchronously inside the user gesture.
      const opening = chrome.sidePanel.open({ tabId: sender.tab.id });
      const storing = chrome.storage.session.set({ pendingWebSelection });
      void Promise.all([opening, storing]).then(() => {
        void chrome.runtime.sendMessage({ type: 'NOETIX_WEBPAGE_ACTION', ...pendingWebSelection }).catch(() => undefined);
        sendResponse({ ok: true });
      }).catch((error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : 'Could not open Noetix.' }));
      return true;
    }

    if (message.type !== 'NOETIX_OPEN_PAGE_ACTION') return false;
    const action = message.action;
    if (typeof action !== 'string' || !['Summary', 'Transcript', 'Chat', 'Notes'].includes(action) || sender.tab?.id === undefined) return false;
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
    };
    // Call open immediately in this user-gesture response. Awaiting storage first
    // drops Chrome's transient activation and causes sidePanel.open() to reject.
    const opening = chrome.sidePanel.open({ tabId: sender.tab.id });
    const storing = chrome.storage.session.set({ pendingSource });
    void Promise.all([opening, storing]).then(() => {
      void chrome.runtime.sendMessage({ type: 'NOETIX_PAGE_ACTION', pendingSource }).catch(() => undefined);
      sendResponse({ ok: true });
    }).catch((error: unknown) => {
      sendResponse({ ok: false, error: error instanceof Error ? error.message : 'Could not open Noetix.' });
    });
    return true;
  });

  registerPdfHighlightMenu((tab) => {
    void chrome.storage.session.set({ [OPENED_FOR_KEY]: { tabId: tab.id, url: tab.url } satisfies OpenedFor });
  });

  chrome.runtime.onInstalled.addListener(() => {
    void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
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
    if (typeof tab.url === 'string') {
      try {
        const url = new URL(tab.url);
        const youtube = url.hostname === 'youtube.com' || url.hostname.endsWith('.youtube.com') || url.hostname === 'youtu.be';
        if (isReaderTab(url.href)) {
          void chrome.storage.session.set({ [OPENED_FOR_KEY]: { tabId: tab.id, url: url.href } satisfies OpenedFor });
        } else if (url.protocol === 'http:' || url.protocol === 'https:' || (url.protocol === 'file:' && isPdfUrl(url.href))) {
          void chrome.storage.session.set({ [OPENED_FOR_KEY]: { tabId: tab.id, url: url.href } satisfies OpenedFor });
          if (!youtube && !isNoetixWebApp(url.href)) {
            pageUrl = url;
            // A local PDF is read through file:///*; Chrome's "Allow access to file URLs" switch gates it too.
            pagePermission = chrome.permissions.request({ origins: [url.protocol === 'file:' ? 'file:///*' : `${url.origin}/*`] });
          }
        } else void chrome.storage.session.remove(OPENED_FOR_KEY);
      } catch { /* Restricted browser pages do not receive page access. */ }
    }
    void chrome.sidePanel.open({ tabId: tab.id }).catch(() => undefined);
    if (pagePermission && pageUrl) {
      const activatedUrl = pageUrl.href;
      void pagePermission.then(async (granted) => {
        if (!granted) {
          void chrome.runtime.sendMessage({ type: 'NOETIX_PAGE_PERMISSION_DENIED', url: activatedUrl }).catch(() => undefined);
          return;
        }
        // Chrome's PDF viewer has no page DOM for the agent; the panel reads the file itself.
        if (!isPdfUrl(activatedUrl)) await chrome.scripting.executeScript({ target: { tabId: tab.id! }, files: ['page-agent.js'] });
        void chrome.runtime.sendMessage({ type: 'NOETIX_PAGE_ACTIVATED', url: activatedUrl }).catch(() => undefined);
      }).catch(() => undefined);
    }
    void chrome.storage.session.get('pendingSource').then(({ pendingSource }) => {
      if (pendingSource) return chrome.storage.session.set({ pendingSource: { ...pendingSource, autoProcess: true } });
      return undefined;
    });
  });

  chrome.tabs.onActivated.addListener((activeInfo) => {
    void chrome.storage.session.get([OPENED_FOR_KEY, HANDOFF_RETURN_TAB_KEY]).then(async (stored) => {
      const openedFor = stored[OPENED_FOR_KEY] as OpenedFor | undefined;
      if (!openedFor || openedFor.tabId === activeInfo.tabId) return;
      const handoff = stored[HANDOFF_RETURN_TAB_KEY] as HandoffReturnTab | undefined;
      const isHandoffTab = Boolean(
        handoff
        && handoff.originTabId === openedFor.tabId
        && Date.now() - handoff.createdAt <= HANDOFF_RETURN_TTL_MS
        && (handoff.handoffTabId === null || handoff.handoffTabId === activeInfo.tabId),
      );
      if (isHandoffTab) return;
      await chrome.storage.session.remove(OPENED_FOR_KEY);
      void chrome.sidePanel.close({ windowId: activeInfo.windowId }).catch(() => undefined);
    });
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
    if (changeInfo.url) void closePanelIfNavigated(tabId, tab.windowId, changeInfo.url);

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
