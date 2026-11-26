import { getActiveTabId } from '../../../shared/utils/tabs';
import { canonicalUrl } from '../../../shared/utils/url';
import type { Highlight } from '../../highlights/types/highlight.types';

/**
 * Side-panel side of the page agent (`public/page-agent.js`), the content
 * script injected into webpages after the user grants site access.
 */

const PRIVATE_HOST = (host: string) =>
  host === 'localhost' || !host.includes('.') || host.endsWith('.local') || host.endsWith('.internal') || /^127\./.test(host) || host === '::1';

export type ExtractedPage = { title?: string; text: string; url?: string };

/** Injects the agent (idempotent) and extracts readable text from the active tab. */
export async function extractActivePage(
  pageUrl: string,
  options: { skipPermissionCheck?: boolean } = {},
): Promise<{ tabId: number; page: ExtractedPage }> {
  const tabId = await getActiveTabId();
  if (tabId === undefined) throw new Error('Could not access the current tab.');
  const parsed = new URL(pageUrl);
  if (PRIVATE_HOST(parsed.hostname.toLowerCase())) {
    throw new Error('Noetix supports public webpages. Local, private, and browser-internal pages are unavailable.');
  }
  if (!options.skipPermissionCheck && !(await chrome.permissions.contains({ origins: [`${parsed.origin}/*`] }))) {
    throw new SiteAccessError('Click the Noetix toolbar button to grant access to this site.');
  }
  await chrome.scripting.executeScript({ target: { tabId }, files: ['page-agent.js'] });
  const result = await chrome.tabs.sendMessage(tabId, { type: 'NOETIX_EXTRACT_PAGE' }) as { title?: string; text?: string; url?: string; error?: string } | undefined;
  const extractedText = result?.text?.trim() ?? '';
  if (extractedText.length < 80) {
    throw new TextCaptureError("We couldn't capture text from this website automatically. Try highlighting the text on the page and clicking Summarize.");
  }
  return { tabId, page: { title: result?.title, text: extractedText, url: result?.url } };
}

export class SiteAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SiteAccessError';
  }
}

export class TextCaptureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TextCaptureError';
  }
}

/**
 * Follows the text selected on this page: what is selected now, then each new selection.
 * Injects the agent first, so a tab left over from before an extension reload works too.
 * Returns the unsubscribe function. Best-effort: without site access nothing is reported.
 */
export function followPageSelection(pageUrl: string, onSelection: (text: string) => void): () => void {
  let active = true;
  const target = canonicalUrl(pageUrl);
  const onMessage = (message: { type?: string; url?: string; text?: string }, sender: chrome.runtime.MessageSender) => {
    if (message?.type !== 'NOETIX_SELECTION_CHANGED' || !message.text || !message.url || !sender.tab?.active) return;
    if (canonicalUrl(message.url) === target) onSelection(message.text);
  };
  chrome.runtime.onMessage.addListener(onMessage);
  void (async () => {
    const tabId = await getActiveTabId();
    if (tabId === undefined) return;
    await chrome.scripting.executeScript({ target: { tabId }, files: ['page-agent.js'] });
    const result = await chrome.tabs.sendMessage(tabId, { type: 'NOETIX_GET_SELECTION' }) as { text?: string } | undefined;
    if (active && result?.text) onSelection(result.text);
  })().catch(() => undefined);
  return () => {
    active = false;
    chrome.runtime.onMessage.removeListener(onMessage);
  };
}

/** Repaints highlights in the page. Best-effort: the tab may have navigated away. */
export async function restorePageHighlights(highlights: readonly Highlight[], tabId?: number): Promise<void> {
  const target = tabId ?? await getActiveTabId();
  if (target === undefined) return;
  await chrome.tabs.sendMessage(target, { type: 'NOETIX_RESTORE_WEBPAGE_HIGHLIGHTS', highlights }).catch(() => undefined);
}

export async function hasSiteAccess(pageUrl: string): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [`${new URL(pageUrl).origin}/*`] });
  } catch {
    return false;
  }
}
