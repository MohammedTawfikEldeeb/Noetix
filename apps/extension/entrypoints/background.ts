export default defineBackground(() => {
  const allowedOrigins = new Set(
    ((import.meta.env.VITE_NOETIX_WEB_ORIGINS as string | undefined) || 'http://localhost:5173,http://127.0.0.1:5173,https://noetix.app')
      .split(',').map((value) => value.trim()).filter(Boolean).map((value) => new URL(value).origin),
  );
  const isWebPage = (rawUrl?: string) => {
    try { const url = new URL(rawUrl || ''); return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== 'youtube.com' && !url.hostname.endsWith('.youtube.com') && url.hostname !== 'youtu.be'; }
    catch { return false; }
  };

  const canonicalUrl = (raw: string) => {
    try {
      const url = new URL(raw);
      url.hash = '';
      for (const key of [...url.searchParams.keys()]) {
        if (key.toLowerCase().startsWith('utm_') || ['fbclid', 'gclid', 'dclid', 'mc_cid', 'mc_eid', 'ref', 'source'].includes(key.toLowerCase())) {
          url.searchParams.delete(key);
        }
      }
      url.hostname = url.hostname.toLowerCase().replace(/\.$/, '');
      url.pathname = url.pathname.replace(/\/{2,}/g, '/') || '/';
      return url.toString();
    } catch {
      return raw;
    }
  };

  const sha256 = async (value: string) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  };

  const getHighlightsForUrl = async (rawUrl: string): Promise<unknown[]> => {
    try {
      const normalized = canonicalUrl(rawUrl);
      const pageId = await sha256(normalized);
      const guestKey = `noetix.webpageGuest.v1.${pageId}`;
      const stored = await chrome.storage.local.get([guestKey, 'noetix.videoCache.v1']);

      const guestPage = stored[guestKey] as { highlights?: unknown[] } | undefined;
      if (Array.isArray(guestPage?.highlights) && guestPage.highlights.length > 0) {
        return guestPage.highlights;
      }

      const videoCache = stored['noetix.videoCache.v1'];
      if (videoCache && typeof videoCache === 'object') {
        for (const entry of Object.values(videoCache) as Array<{ videoId?: string; webpage?: { pageId?: string; url?: string }; highlights?: unknown[] }>) {
          if (!entry || typeof entry !== 'object') continue;
          const entryPageId = entry.videoId || entry.webpage?.pageId;
          const entryUrl = entry.webpage?.url;
          if (entryPageId === pageId || (entryUrl && canonicalUrl(entryUrl) === normalized)) {
            if (Array.isArray(entry.highlights) && entry.highlights.length > 0) {
              return entry.highlights;
            }
          }
        }
      }
      return [];
    } catch {
      return [];
    }
  };

  chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
    let senderOrigin = '';
    try { senderOrigin = new URL(sender.url || '').origin; } catch { /* Reject URLs that cannot be parsed. */ }
    if (!allowedOrigins.has(senderOrigin) || !message || typeof message !== 'object') return false;
    if (message.type === 'NOETIX_PREFERENCES_UPDATED') {
      const payload = message as { userId?: unknown; preferences?: Record<string, unknown> };
      if (typeof payload.userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.userId)) return false;
      const lang = typeof payload.preferences?.language === 'string' && ['auto', 'en', 'ar', 'es', 'fr', 'de', 'pt', 'hi', 'ja', 'ko', 'zh'].includes(payload.preferences.language)
        ? payload.preferences.language : 'auto';
      const summaryType = typeof payload.preferences?.default_summary_type === 'string' && ['quick', 'detailed', 'transcript'].includes(payload.preferences.default_summary_type)
        ? payload.preferences.default_summary_type : 'detailed';
      const storageKey = `noetix.outputLanguage.v1.${encodeURIComponent(payload.userId)}`;
      const prefKey = `noetix.preferences.v1.${encodeURIComponent(payload.userId)}`;
      void chrome.storage.local.set({
        [storageKey]: { language: lang, summaryType, cachedAt: Date.now() },
        [prefKey]: { ...payload.preferences, cachedAt: Date.now() },
      }).then(() => {
        chrome.runtime.sendMessage({
          type: 'NOETIX_PREFERENCES_CHANGED',
          userId: payload.userId,
          preferences: payload.preferences,
        }).catch(() => undefined);
        sendResponse({ ok: true });
      });
      return true;
    }
    if (message.type === 'NOETIX_NOTION_STATUS_CHANGED') {
      const payload = message as { userId?: unknown; notion?: Record<string, unknown> };
      if (typeof payload.userId !== 'string') return false;
      const profileKey = `noetix.authMeProfile.v1.${encodeURIComponent(payload.userId)}`;
      void chrome.storage.local.get(profileKey).then((stored) => {
        const profile = stored[profileKey] as Record<string, unknown> | undefined;
        if (profile && typeof profile === 'object') {
          profile.integrations = { ...(profile.integrations as Record<string, unknown> || {}), notion: payload.notion };
          profile.cachedAt = Date.now();
          return chrome.storage.local.set({ [profileKey]: profile });
        }
        return chrome.storage.local.remove(profileKey);
      }).then(() => {
        chrome.runtime.sendMessage({
          type: 'NOETIX_NOTION_STATUS_CHANGED',
          userId: payload.userId,
          notion: payload.notion,
        }).catch(() => undefined);
        sendResponse({ ok: true });
      });
      return true;
    }
    if (message.type !== 'NOETIX_AUTH_SUCCESS') return false;
    const payload = message as { accessToken?: unknown; refreshToken?: unknown; destination?: unknown; contentType?: unknown };
    if (typeof payload.accessToken !== 'string' || typeof payload.refreshToken !== 'string') return false;
    void chrome.storage.local.set({ pendingAuthSession: {
      accessToken: payload.accessToken,
      refreshToken: payload.refreshToken,
      destination: typeof payload.destination === 'string' ? payload.destination : null,
      contentType: typeof payload.contentType === 'string' ? payload.contentType : null,
    } }).then(() => sendResponse({ ok: true }));
    return true;
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message && typeof message === 'object' && message.type === 'NOETIX_GET_PAGE_HIGHLIGHTS' && typeof message.url === 'string') {
      void getHighlightsForUrl(message.url).then((highlights) => {
        sendResponse({ ok: true, highlights });
      }).catch(() => sendResponse({ ok: false, highlights: [] }));
      return true;
    }
    if (message && typeof message === 'object' && message.type === 'NOETIX_WEBPAGE_NAVIGATED' && sender.tab?.id !== undefined && typeof message.url === 'string') {
      const navigatingTabId = sender.tab.id;
      const windowId = sender.tab.windowId;
      void chrome.storage.session.get('noetixActiveWebPage').then(async ({ noetixActiveWebPage }) => {
        const openedFor = noetixActiveWebPage as { tabId?: number; url?: string } | undefined;
        if (!openedFor || openedFor.tabId !== navigatingTabId || openedFor.url === message.url) return;
        await chrome.storage.session.remove('noetixActiveWebPage');
        if (windowId !== undefined) void chrome.sidePanel.close({ windowId }).catch(() => undefined);
      });
      return false;
    }
    if (message && typeof message === 'object' && message.type === 'NOETIX_WEBPAGE_ACTION') {
      if (sender.tab?.id === undefined || typeof message.selectedText !== 'string') return false;
      let pageUrl: URL;
      let tabUrl: URL;
      try { pageUrl = new URL(sender.url || sender.tab.url || ''); tabUrl = new URL(sender.tab.url || ''); } catch { return false; }
      if (!['http:', 'https:'].includes(pageUrl.protocol) || pageUrl.origin !== tabUrl.origin) return false;
      const action = message.action;
      if (!['highlight', 'summary', 'note', 'chat'].includes(action)) return false;
      const anchor = message.anchorData && typeof message.anchorData === 'object' ? message.anchorData as Record<string, unknown> : {};
      const pendingWebSelection = {
        url: pageUrl.toString(), action, selectedText: message.selectedText.slice(0, 20_000),
        anchorData: { exact: String(anchor.exact || '').slice(0, 20_000), prefix: String(anchor.prefix || '').slice(0, 100), suffix: String(anchor.suffix || '').slice(0, 100) },
        color: ['blue', 'yellow', 'green', 'pink'].includes(message.color) ? message.color : null,
        actionId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      };
      const opening = chrome.sidePanel.open({ tabId: sender.tab.id });
      const storing = chrome.storage.session.set({ pendingWebSelection });
      void Promise.all([opening, storing]).then(() => {
        void chrome.runtime.sendMessage({ type: 'NOETIX_WEBPAGE_ACTION', ...pendingWebSelection }).catch(() => undefined);
        sendResponse({ ok: true });
      }).catch((error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : 'Could not open Noetix.' }));
      return true;
    }
    if (!message || typeof message !== 'object' || message.type !== 'NOETIX_OPEN_PAGE_ACTION') return false;
    const action = message.action;
    if (!['Summary', 'Transcript', 'Chat', 'Notes'].includes(action) || sender.tab?.id === undefined) return false;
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
      actionId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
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

  chrome.runtime.onInstalled.addListener(() => {
    void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
  });

  chrome.action.onClicked.addListener((tab) => {
    if (tab.id === undefined) return;
    let pagePermission: Promise<boolean> | undefined;
    let pageUrl: URL | undefined;
    if (typeof tab.url === 'string') {
      try {
        const url = new URL(tab.url);
        const youtube = url.hostname === 'youtube.com' || url.hostname.endsWith('.youtube.com') || url.hostname === 'youtu.be';
        if (!youtube && (url.protocol === 'http:' || url.protocol === 'https:')) {
          pageUrl = url;
          void chrome.storage.session.set({ noetixActiveWebPage: { tabId: tab.id, url: url.href } });
          pagePermission = chrome.permissions.request({ origins: [`${url.origin}/*`] });
        } else void chrome.storage.session.remove('noetixActiveWebPage');
      } catch { /* Restricted browser pages do not receive page access. */ }
    }
    const opening = chrome.sidePanel.open({ tabId: tab.id });
    void opening.catch(() => undefined);
    if (pagePermission && pageUrl) {
          void pagePermission.then(async (granted) => {
            if (!granted) {
              void chrome.runtime.sendMessage({ type: 'NOETIX_PAGE_PERMISSION_DENIED', url: pageUrl!.href }).catch(() => undefined);
              return;
            }
            await chrome.scripting.executeScript({ target: { tabId: tab.id! }, files: ['page-agent.js'] });
            void chrome.runtime.sendMessage({ type: 'NOETIX_PAGE_ACTIVATED', url: pageUrl!.href }).catch(() => undefined);
          }).catch(() => undefined);
    }
    void chrome.storage.session.get('pendingSource').then(({ pendingSource }) => {
      if (pendingSource) return chrome.storage.session.set({ pendingSource: { ...pendingSource, autoProcess: true } });
      return undefined;
    });
  });

  chrome.tabs.onActivated.addListener((activeInfo) => {
    void chrome.storage.session.get('noetixActiveWebPage').then(async ({ noetixActiveWebPage }) => {
      const openedFor = noetixActiveWebPage as { tabId?: number } | undefined;
      if (!openedFor || openedFor.tabId === activeInfo.tabId) return;
      await chrome.storage.session.remove('noetixActiveWebPage');
      void chrome.sidePanel.close({ windowId: activeInfo.windowId }).catch(() => undefined);
    });
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    const tabUrl = tab.url || changeInfo.url;
    if (!tabUrl || !isWebPage(tabUrl)) return;

    if (changeInfo.url) {
      void chrome.storage.session.get('noetixActiveWebPage').then(async ({ noetixActiveWebPage }) => {
        const openedFor = noetixActiveWebPage as { tabId?: number; url?: string } | undefined;
        if (!openedFor || openedFor.tabId !== tabId || openedFor.url === changeInfo.url) return;
        await chrome.storage.session.remove('noetixActiveWebPage');
        if (tab.windowId !== undefined) void chrome.sidePanel.close({ windowId: tab.windowId }).catch(() => undefined);
      });
    }

    if (changeInfo.status === 'complete') {
      try {
        const url = new URL(tabUrl);
        void chrome.permissions.contains({ origins: [`${url.origin}/*`] }).then(async (granted) => {
          if (!granted) return;
          await chrome.scripting.executeScript({ target: { tabId }, files: ['page-agent.js'] }).catch(() => undefined);
        });
      } catch { /* Ignore */ }
    }
  });

  const injectIntoExistingTabs = async () => {
    try {
      const tabs = await chrome.tabs.query({});
      for (const tab of tabs) {
        if (tab.id !== undefined && tab.url && isWebPage(tab.url)) {
          try {
            const url = new URL(tab.url);
            const granted = await chrome.permissions.contains({ origins: [`${url.origin}/*`] });
            if (granted) {
              await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['page-agent.js'] }).catch(() => undefined);
            }
          } catch { /* Ignore */ }
        }
      }
    } catch { /* Ignore */ }
  };
  void injectIntoExistingTabs();

});
