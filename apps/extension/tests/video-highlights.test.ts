import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ userId: null as string | null }));
const api = vi.hoisted(() => ({ save: vi.fn(), createNote: vi.fn() }));
vi.mock('../features/auth/services/auth.service', () => ({
  getApiBase: async () => 'http://api.test',
  supabase: { auth: { getSession: async () => ({ data: { session: session.userId ? { user: { id: session.userId } } : null } }) } },
  authenticatedFetch: vi.fn(),
  apiFetch: vi.fn(),
}));
vi.mock('../features/highlights/services/highlights.api', () => ({ saveHighlight: api.save, deleteHighlight: vi.fn() }));
vi.mock('../features/notes/services/notes.api', () => ({ createNote: api.createNote, updateNote: vi.fn(), deleteNote: vi.fn() }));

import { highlightsBody } from '../features/exports/services/markdown-export';
import { applyUserDataPatches } from '../features/content/cache/content-cache.patches';
import type { ContentCacheCoordinator } from '../features/content/cache/content-cache.coordinator';
import { VIDEO_HIGHLIGHT_MESSAGES } from '../features/video/services/video-highlight.messages';
import { videoHighlightHandlers } from '../features/video/services/video-highlights.background';

const anchor = { exact: 'key idea', prefix: '', suffix: '', start_seconds: '754.2', end_seconds: '760' };
const highlight = { id: 'h1', selected_text: 'key idea', color: 'green' as const, anchor_data: anchor };
const youtube = { tab: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' } } as chrome.runtime.MessageSender;
const patchUserData = vi.fn(async () => ({ stored: true }));
const handlers = videoHighlightHandlers({ patchUserData } as unknown as ContentCacheCoordinator);
const save = (sender = youtube) => handlers[VIDEO_HIGHLIGHT_MESSAGES.save]!({
  videoId: 'dQw4w9WgXcQ', contentId: 'c1',
  request: { selected_text: 'key idea', anchor_data: anchor, color: 'green', note: 'why it matters', noteId: null },
}, sender);

beforeEach(() => {
  chrome.runtime.sendMessage = vi.fn(async () => undefined) as unknown as typeof chrome.runtime.sendMessage;
  session.userId = 'user-1';
  api.save.mockResolvedValue(highlight);
  api.createNote.mockResolvedValue({ id: 'n1', body: 'why it matters' });
});

describe('highlighting from the YouTube overlay', () => {
  it('answers only a YouTube tab, and says when signed out', async () => {
    await expect(save({ tab: { url: 'https://example.com' } } as chrome.runtime.MessageSender)).rejects.toThrow('Open a YouTube video');
    session.userId = null;
    await expect(handlers[VIDEO_HIGHLIGHT_MESSAGES.load]!({ videoId: 'dQw4w9WgXcQ' }, youtube)).resolves.toEqual({ status: 'signed_out' });
    await expect(save()).rejects.toThrow('Sign in');
  });

  it('saves the highlight, then its note at the passage’s start, and mirrors both', async () => {
    await save();
    expect(api.createNote).toHaveBeenCalledWith('http://api.test', 'c1', { body: 'why it matters', start_seconds: 754.2, source_text: 'key idea' });
    expect(patchUserData).toHaveBeenCalledWith('user-1', 'youtube:dQw4w9WgXcQ', [
      { op: 'upsertHighlight', highlight }, { op: 'upsertNote', note: { id: 'n1', body: 'why it matters' } },
    ]);
  });

  it('upserts a highlight in the cache mirror without duplicating it', () => {
    const source = { sourceType: 'youtube' as const, sourceId: 'dQw4w9WgXcQ' };
    const next = applyUserDataPatches(null, source, [{ op: 'upsertHighlight', highlight }, { op: 'upsertHighlight', highlight: { ...highlight, color: 'red' } }], 1);
    expect(next.highlights).toEqual([{ ...highlight, color: 'red' }]);
  });

  it('exports each video highlight with a link to its moment', () => {
    expect(highlightsBody({ highlights: [highlight], url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }))
      .toBe('## Green\n\n> key idea\n\n[12:34](https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=754s)');
  });
});
