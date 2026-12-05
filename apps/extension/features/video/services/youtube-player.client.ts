import { getActiveTabId } from '../../../shared/utils/tabs';

/** Side-panel side of the YouTube content script (`entrypoints/youtube.content`). */

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * Chrome adds the content script only when a page loads, so a tab that was already open when
 * Noetix was installed, updated or reloaded has none that answers. Add it without reloading.
 */
export async function injectYouTubeScript(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content-scripts/youtube.js'] });
}

/** Current player time, retrying while the content script attaches. */
export async function readCurrentVideoTime(): Promise<number | null> {
  const tabId = await getActiveTabId();
  if (tabId === undefined) return null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const result = await chrome.tabs.sendMessage(tabId, { type: 'NOETIX_GET_VIDEO_TIME' }) as { currentTime?: number | null } | undefined;
      if (typeof result?.currentTime === 'number' && Number.isFinite(result.currentTime)) return Math.max(0, result.currentTime);
    } catch {
      // The script may still be attaching; if it stays silent, this tab doesn't have it.
      if (attempt === 2) await injectYouTubeScript(tabId).catch(() => undefined);
    }
    if (attempt < 3) await wait(250);
  }
  return null;
}

export async function seekVideo(seconds: number): Promise<void> {
  const tabId = await getActiveTabId();
  if (tabId === undefined) throw new Error('Open this video in YouTube to jump to that moment.');
  const send = () => chrome.tabs.sendMessage(tabId, { type: 'NOETIX_SEEK_VIDEO', seconds }) as Promise<{ ok?: boolean } | undefined>;
  const result = await send().catch(async () => {
    await injectYouTubeScript(tabId);
    return send();
  });
  if (!result?.ok) throw new Error('Couldn’t seek the YouTube player to that moment.');
}
