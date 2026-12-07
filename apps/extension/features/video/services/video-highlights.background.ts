import { ApiRequestError, billingErrorCode } from '../../../infrastructure/api/api-errors';
import { InvalidMessageError, type RuntimeHandler } from '../../../infrastructure/messaging/runtime-messaging';
import { errorMessage, isNonEmptyString, isRecord } from '../../../shared/utils/guards';
import { youtubeVideoId } from '../../../shared/utils/url';
import { getApiBase, supabase } from '../../auth/services/auth.service';
import type { ContentCacheCoordinator } from '../../content/cache/content-cache.coordinator';
import type { UserDataPatch } from '../../content/cache/content-cache.types';
import { getYoutubeContent } from '../../content/services/content.api';
import { isHighlightColor, normalizeAnchor } from '../../highlights/utils/highlight.utils';
import { streamYoutubeTranscript } from '../../transcripts/services/transcript.api';
import { videoResourceKey } from '../cache/video-cache';
import { readHighlightColor, rememberHighlightColor } from './highlight-color.storage';
import { VIDEO_HIGHLIGHT_MESSAGES, VIDEO_HIGHLIGHTS_CHANGED, type VideoHighlightsState } from './video-highlight.messages';
import { removeVideoHighlight, saveVideoHighlight } from './video-highlights.api';

/** Runs in the background: signs the overlay's requests and keeps the cache mirror current. */
export function videoHighlightHandlers(cache: ContentCacheCoordinator): Record<string, RuntimeHandler> {
  const request = (payload: unknown, sender: chrome.runtime.MessageSender) => {
    // Only the YouTube content script of this extension asks for these.
    if (!sender.tab?.url || !youtubeVideoId(sender.tab.url)) throw new InvalidMessageError('Open a YouTube video first.');
    if (!isRecord(payload) || typeof payload.videoId !== 'string' || !/^[\w-]{11}$/.test(payload.videoId)) {
      throw new InvalidMessageError('Invalid video.');
    }
    return { videoId: payload.videoId, body: payload };
  };
  const currentUser = async () => (await supabase.auth.getSession()).data.session?.user.id ?? null;

  const mirror = (userId: string, videoId: string, patches: UserDataPatch[]) =>
    cache.patchUserData(userId, videoResourceKey(videoId), patches)
      .catch((error: unknown) => console.warn('[Noetix] Highlight cache update skipped:', errorMessage(error, String(error))));

  const announce = (videoId: string) => {
    // Nobody is listening when the side panel is closed.
    void chrome.runtime.sendMessage({ type: VIDEO_HIGHLIGHTS_CHANGED, videoId }).catch(() => undefined);
  };

  return {
    [VIDEO_HIGHLIGHT_MESSAGES.load]: async (payload, sender): Promise<VideoHighlightsState> => {
      const { videoId } = request(payload, sender);
      const userId = await currentUser();
      if (!userId) return { status: 'signed_out' };
      const apiBase = await getApiBase();
      let saved = await getYoutubeContent(apiBase, videoId);
      if (!saved?.transcript?.segments?.length) {
        try {
          const loaded = await streamYoutubeTranscript(apiBase, videoId, { onStage: () => undefined, onChunk: () => undefined });
          if (!loaded) throw new Error('Could not load this transcript.');
          await cache.patchArtifacts(userId, videoResourceKey(videoId), [{ op: 'setTranscript', transcript: { language: loaded.result.language ?? null, segments: loaded.segments } }]);
        } catch (error) {
          if (billingErrorCode(error)) return { status: 'limit', message: errorMessage(error, 'You’ve reached your transcript limit.') };
          if (error instanceof ApiRequestError && error.code === 'TRANSCRIPT_UNAVAILABLE') return { status: 'no_transcript' };
          throw error;
        }
        saved = await getYoutubeContent(apiBase, videoId);
      }
      if (!saved?.transcript?.segments?.length) return { status: 'no_transcript' };
      await mirror(userId, videoId, [{ op: 'replace', contentId: saved.id, notes: saved.notes, highlights: saved.highlights, conversations: saved.conversations }]);
      return { status: 'ready', contentId: saved.id, segments: saved.transcript.segments, highlights: saved.highlights, notes: saved.notes, color: await readHighlightColor() };
    },

    [VIDEO_HIGHLIGHT_MESSAGES.save]: async (payload, sender) => {
      const { videoId, body } = request(payload, sender);
      const userId = await currentUser();
      if (!userId) throw new Error('Sign in to Noetix to highlight.');
      const input = body.request;
      if (!isNonEmptyString(body.contentId) || !isRecord(input) || !isNonEmptyString(input.selected_text) || !isHighlightColor(input.color)) {
        throw new InvalidMessageError('Invalid highlight.');
      }
      const saved = await saveVideoHighlight(await getApiBase(), body.contentId, {
        selected_text: input.selected_text.slice(0, 20_000),
        anchor_data: normalizeAnchor(input.anchor_data),
        color: input.color,
        note: typeof input.note === 'string' ? input.note.trim().slice(0, 4_000) : '',
        noteId: isNonEmptyString(input.noteId) ? input.noteId : null,
      });
      await rememberHighlightColor(input.color);
      await mirror(userId, videoId, [
        { op: 'upsertHighlight', highlight: saved.highlight },
        ...(saved.note ? [{ op: 'upsertNote' as const, note: saved.note }] : []),
        ...(saved.removedNoteId ? [{ op: 'removeNote' as const, noteId: saved.removedNoteId }] : []),
      ]);
      announce(videoId);
      return saved;
    },

    [VIDEO_HIGHLIGHT_MESSAGES.remove]: async (payload, sender) => {
      const { videoId, body } = request(payload, sender);
      const userId = await currentUser();
      if (!userId) throw new Error('Sign in to Noetix to highlight.');
      if (!isNonEmptyString(body.highlightId)) throw new InvalidMessageError('Invalid highlight.');
      await removeVideoHighlight(await getApiBase(), body.highlightId);
      await mirror(userId, videoId, [{ op: 'removeHighlight', highlightId: body.highlightId }]);
      announce(videoId);
      return null;
    },
  };
}
