/** Links into the Noetix web app (sign-in hand-off, settings, Notion OAuth). */

export const noetixWebBase = ((import.meta.env.VITE_NOETIX_WEB_URL as string | undefined) || 'http://localhost:5173').replace(/\/$/, '');

/** Where Notion is connected: the integrations section of the web preferences page. */
export const integrationsUrl = `${noetixWebBase}/account/preferences#integrations`;

export const HANDOFF_RETURN_TAB_KEY = 'noetixHandoffReturnTab';
export const HANDOFF_RETURN_TTL_MS = 15 * 60_000;

export type HandoffReturnTab = {
  originTabId: number;
  originWindowId?: number;
  /** `null` briefly while `chrome.tabs.create` is in flight until the sign-in tab has an id. */
  handoffTabId: number | null;
  createdAt: number;
};

/** Opens a web hand-off tab and remembers the current tab so we can bounce straight back when done. */
async function openHandoffTab(url: string): Promise<void> {
  const [originTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  const createdAt = Date.now();
  if (originTab?.id !== undefined) {
    const pending: HandoffReturnTab = {
      originTabId: originTab.id,
      originWindowId: originTab.windowId,
      handoffTabId: null,
      createdAt,
    };
    await chrome.storage.session.set({ [HANDOFF_RETURN_TAB_KEY]: pending }).catch(() => undefined);
  }
  const createdTab = await chrome.tabs.create({ url });
  if (createdTab.id !== undefined) {
    // Keep the login/Notion tab full-width while leaving the side panel open on the origin tab.
    if (!import.meta.env.FIREFOX) void chrome.sidePanel?.setOptions?.({ tabId: createdTab.id, enabled: false }).catch(() => undefined);
    if (originTab?.id !== undefined) {
      const record: HandoffReturnTab = {
        originTabId: originTab.id,
        originWindowId: originTab.windowId,
        handoffTabId: createdTab.id,
        createdAt,
      };
      await chrome.storage.session.set({ [HANDOFF_RETURN_TAB_KEY]: record }).catch(() => undefined);
    }
  }
}

/**
 * Focuses the tab that started the hand-off flow and closes the temporary web tab.
 * Only closes `senderTabId` when it matches the tab opened by this extension AND the origin tab still exists.
 */
export async function returnToOriginTab(senderTabId?: number): Promise<boolean> {
  if (senderTabId === undefined) return false;
  const stored = await chrome.storage.session.get(HANDOFF_RETURN_TAB_KEY).catch(() => ({}));
  const record = (stored as Record<string, unknown>)[HANDOFF_RETURN_TAB_KEY] as HandoffReturnTab | undefined;
  if (!record || record.handoffTabId !== senderTabId) return false;
  await chrome.storage.session.remove(HANDOFF_RETURN_TAB_KEY).catch(() => undefined);
  if (Date.now() - record.createdAt > HANDOFF_RETURN_TTL_MS) return false;

  try {
    await chrome.tabs.update(record.originTabId, { active: true });
    if (record.originWindowId !== undefined) {
      await chrome.windows.update(record.originWindowId, { focused: true }).catch(() => undefined);
    }
  } catch {
    // Origin tab was closed in the meantime; keep the web tab open so the user isn't left stranded.
    return false;
  }

  if (senderTabId !== record.originTabId) {
    await chrome.tabs.remove(senderTabId).catch(() => undefined);
  }
  return true;
}

export async function openIntegrations(): Promise<void> {
  await openHandoffTab(integrationsUrl);
}

/** Opens the web app directly into Notion OAuth and returns to the current tab once connected. */
export async function openNotionConnect(): Promise<void> {
  const url = new URL('/account/preferences', `${noetixWebBase}/`);
  url.searchParams.set('connect', 'notion');
  url.searchParams.set('handoff', '1');
  url.hash = 'integrations';
  await openHandoffTab(url.toString());
}

/** Opens the web sign-in page; the site hands the session back to the extension. */
export async function openSignIn(params: Record<string, string> = {}): Promise<void> {
  const url = new URL('/login', `${noetixWebBase}/`);
  url.searchParams.set('handoff', '1');
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  await openHandoffTab(url.toString());
}
