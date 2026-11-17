export default defineBackground(() => {
  const allowedOrigins = new Set(
    ((import.meta.env.VITE_NOETIX_WEB_ORIGINS as string | undefined) || 'http://localhost:5173,http://127.0.0.1:5173,https://noetix.app')
      .split(',').map((value) => value.trim()).filter(Boolean).map((value) => new URL(value).origin),
  );

  chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
    let senderOrigin = '';
    try { senderOrigin = new URL(sender.url || '').origin; } catch { /* Reject URLs that cannot be parsed. */ }
    if (!allowedOrigins.has(senderOrigin) || !message || typeof message !== 'object' || message.type !== 'NOETIX_AUTH_SUCCESS') return false;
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
    void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  });

  chrome.action.onClicked.addListener(async (tab) => {
    if (tab.id === undefined) return;
    const { pendingSource } = await chrome.storage.session.get('pendingSource');
    if (pendingSource) {
      await chrome.storage.session.set({ pendingSource: { ...pendingSource, autoProcess: true } });
    }
  });

});
