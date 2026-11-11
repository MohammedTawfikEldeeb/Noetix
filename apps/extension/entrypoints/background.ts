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

});
