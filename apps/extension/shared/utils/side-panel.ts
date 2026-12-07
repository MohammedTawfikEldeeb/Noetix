/**
 * Every browser tab gets its own side panel: Chrome hides it while another tab
 * is in front and brings the same panel back on return.
 */

/** The tab a side panel page belongs to; undefined outside a side panel. */
export const panelTabId: number | undefined = (() => {
  const value = Number(new URLSearchParams(globalThis.location?.search ?? '').get('tabId') || NaN);
  return Number.isInteger(value) ? value : undefined;
})();

/** False for events addressed to the panel of a different tab. */
export const isForThisPanel = (tabId?: number): boolean =>
  panelTabId === undefined || tabId === undefined || tabId === panelTabId;

/** Session key holding the page a tab's panel was opened for. */
export const panelPageKey = (tabId: number) => `noetixPanel:${tabId}`;

export function rememberPanelPage(tabId: number, url: string): Promise<void> {
  return chrome.storage.session.set({ [panelPageKey(tabId)]: url });
}

/** Must be called synchronously inside the user gesture, so nothing is awaited before `open`. */
export function openSidePanel(tabId: number, url?: string): Promise<void> {
  void chrome.sidePanel.setOptions({ tabId, path: `sidepanel.html?tabId=${tabId}`, enabled: true }).catch(() => undefined);
  const opening = chrome.sidePanel.open({ tabId });
  if (url) void rememberPanelPage(tabId, url).catch(() => undefined);
  return opening;
}
