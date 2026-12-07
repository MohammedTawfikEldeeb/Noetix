import { panelTabId } from './side-panel';

/** The page the side panel is working with: its own tab, else the last focused window's active tab. */
export async function getActiveTab(): Promise<chrome.tabs.Tab | undefined> {
  if (panelTabId !== undefined) return chrome.tabs.get(panelTabId).catch(() => undefined);
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

export async function getActiveTabId(): Promise<number | undefined> {
  return (await getActiveTab())?.id;
}
