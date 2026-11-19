import { getActiveTabId } from '../../../shared/utils/tabs';
import type { Segment } from '../../transcripts/types/transcript.types';

/** Side-panel side of the YouTube content script (`entrypoints/youtube.content`). */

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** Current player time, retrying while the content script attaches. */
export async function readCurrentVideoTime(): Promise<number | null> {
  const tabId = await getActiveTabId();
  if (tabId === undefined) return null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const result = await chrome.tabs.sendMessage(tabId, { type: 'NOETIX_GET_VIDEO_TIME' }) as { currentTime?: number | null } | undefined;
      if (typeof result?.currentTime === 'number' && Number.isFinite(result.currentTime)) return Math.max(0, result.currentTime);
    } catch { /* The content script may still be attaching to the page; retry below. */ }
    if (attempt < 3) await wait(250);
  }
  return null;
}

export async function seekVideo(seconds: number): Promise<void> {
  const tabId = await getActiveTabId();
  if (tabId === undefined) throw new Error('Open this video in YouTube to jump to that moment.');
  const result = await chrome.tabs.sendMessage(tabId, { type: 'NOETIX_SEEK_VIDEO', seconds }) as { ok?: boolean } | undefined;
  if (!result?.ok) throw new Error('Couldn’t seek the YouTube player to that moment.');
}

export type VideoPageContext = { title?: string; author?: string | null; transcript?: Segment[] };

/** Title/author/open-transcript rows scraped from the watch page, when available. */
export async function readVideoPageContext(): Promise<VideoPageContext> {
  const tabId = await getActiveTabId();
  if (tabId === undefined) return {};
  try {
    return await chrome.tabs.sendMessage(tabId, { type: 'NOETIX_READ_VIDEO_CONTEXT' }) as VideoPageContext;
  } catch {
    // The YouTube transcript panel may not be open; processing works without it.
    return {};
  }
}
