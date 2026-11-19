/** The active tab of the last focused window — the page the side panel is working with. */
export async function getActiveTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

export async function getActiveTabId(): Promise<number | undefined> {
  return (await getActiveTab())?.id;
}
