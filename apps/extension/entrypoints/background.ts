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
