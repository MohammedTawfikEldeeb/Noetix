import { chromeStorage } from '../../../infrastructure/storage/chrome-storage';
import type { PendingGuestResult } from '../../content/services/content.api';
import type { Note } from '../../notes/types/note.types';
import { youtubeVideoId } from '../../../shared/utils/url';

/**
 * The one free video a signed-out user may process. It is kept on this
 * device (never in the evictable cache) until the user signs in, when it is
 * imported into their library and cleared.
 */

const GUEST_VIDEO_ID_KEY = 'guestVideoId';
const PENDING_GUEST_RESULT_KEY = 'pendingGuestResult';

export async function readGuestVideo(): Promise<{ usedVideoId: string | null; pending: PendingGuestResult | null }> {
  const stored = await chromeStorage.get<Record<string, unknown>>([GUEST_VIDEO_ID_KEY, PENDING_GUEST_RESULT_KEY]);
  const pending = stored[PENDING_GUEST_RESULT_KEY] as PendingGuestResult | undefined;
  return {
    usedVideoId: typeof stored[GUEST_VIDEO_ID_KEY] === 'string' ? stored[GUEST_VIDEO_ID_KEY] as string : null,
    pending: pending && typeof pending.source_url === 'string' && Array.isArray(pending.transcript) ? pending : null,
  };
}

export function guestResultVideoId(pending: PendingGuestResult | null): string | undefined {
  return pending ? youtubeVideoId(pending.source_url) : undefined;
}

/** Saving the same video again (a transcript refresh) keeps the summary and notes made on it. */
export async function saveGuestVideo(videoId: string, result: PendingGuestResult): Promise<void> {
  const { pending } = await readGuestVideo();
  const kept = pending && guestResultVideoId(pending) === videoId ? pending : null;
  await chromeStorage.set({ [GUEST_VIDEO_ID_KEY]: videoId, [PENDING_GUEST_RESULT_KEY]: { ...kept, ...result } });
}

/** The free summary this guest already has for the video, if any. Asking the API again would only be refused. */
export async function savedGuestSummary(videoId: string | undefined): Promise<string | null> {
  const { pending } = await readGuestVideo();
  return videoId && pending?.summary && guestResultVideoId(pending) === videoId ? pending.summary : null;
}

export async function saveGuestSummary(summary: string): Promise<void> {
  const { pending } = await readGuestVideo();
  if (pending) await chromeStorage.set({ [PENDING_GUEST_RESULT_KEY]: { ...pending, summary } });
}

/** Throws rather than dropping the note when this video's guest copy is not on the device. */
export async function saveGuestNotes(videoId: string, notes: Note[]): Promise<void> {
  const { pending } = await readGuestVideo();
  if (!pending || guestResultVideoId(pending) !== videoId) throw new Error('Reload this video to save notes with it.');
  await chromeStorage.set({ [PENDING_GUEST_RESULT_KEY]: { ...pending, notes } });
}

/** Called only after the import into the user's library succeeded. */
export async function clearPendingGuestResult(): Promise<void> {
  await chromeStorage.remove(PENDING_GUEST_RESULT_KEY);
}
