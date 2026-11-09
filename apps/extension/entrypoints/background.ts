export default defineBackground(() => {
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

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== 'NOETIX_OPEN_AND_PROCESS') return;

    const tabId = sender.tab?.id;
    if (tabId === undefined) {
      sendResponse({ ok: false, error: 'No active browser tab was found.' });
      return;
    }

    void (async () => {
      try {
        await chrome.storage.session.set({
          pendingSource: { url: sender.tab?.url, title: sender.tab?.title, autoProcess: true },
        });
        sendResponse({ ok: true, opened: false });
      } catch {
        sendResponse({ ok: false, opened: false, error: 'Chrome saved the video, but could not open the panel. Click the Noetix toolbar icon to continue.' });
      }
    })();
    return true;
  });
});
