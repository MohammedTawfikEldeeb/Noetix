import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../features/auth/services/auth.service';
import { getWebpage, getYoutubeContent } from '../features/content/services/content.api';
import { deleteHighlight, saveHighlight } from '../features/highlights/services/highlights.api';
import { isSameHighlightTarget, normalizeAnchor, toHighlight } from '../features/highlights/utils/highlight.utils';
import { createNote, deleteNote, updateNote } from '../features/notes/services/notes.api';

const API = 'https://api.test/api/v1';
type Call = { url: string; method: string; body: unknown; auth: string | null };

let calls: Call[];
let responder: (call: Call) => Response;

beforeEach(() => {
  calls = [];
  vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({ data: { session: { access_token: 'user-token' } }, error: null } as never);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const call: Call = {
      url,
      method: init.method ?? 'GET',
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      auth: new Headers(init.headers).get('Authorization'),
    };
    calls.push(call);
    return responder(call);
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('notes API', () => {
  it('creates a YouTube note anchored to a timestamp, scoped by the auth token', async () => {
    responder = () => json({ id: 'n1', body: 'Key point', start_seconds: 83.5, source_text: 'context', instruction: null }, 201);
    const note = await createNote(API, 'content-1', { body: 'Key point', start_seconds: 83.5, source_text: 'context' });
    expect(note).toMatchObject({ id: 'n1', start_seconds: 83.5 });
    expect(calls[0]).toMatchObject({ url: `${API}/content/content-1/notes`, method: 'POST', auth: 'Bearer user-token' });
    expect(calls[0]!.body).toEqual({ body: 'Key point', start_seconds: 83.5, source_text: 'context', instruction: null });
  });

  it('creates a webpage note anchored by its quoted source text', async () => {
    responder = () => json({ id: 'n2', body: 'Thought', start_seconds: null, source_text: 'quoted passage' }, 201);
    await createNote(API, 'page-content', { body: 'Thought', source_text: 'quoted passage' });
    expect(calls[0]!.body).toMatchObject({ start_seconds: null, source_text: 'quoted passage' });
  });

  it('updates and deletes notes', async () => {
    responder = (call) => call.method === 'DELETE' ? new Response(null, { status: 204 }) : json({ id: 'n1', body: 'Edited' });
    expect((await updateNote(API, 'n1', 'Edited')).body).toBe('Edited');
    await deleteNote(API, 'n1');
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([`PATCH ${API}/content/notes/n1`, `DELETE ${API}/content/notes/n1`]);
  });

  it('surfaces backend errors (e.g. another user’s note) instead of swallowing them', async () => {
    responder = () => json({ detail: 'Note not found.' }, 404);
    await expect(deleteNote(API, 'someone-elses-note')).rejects.toMatchObject({ message: 'Note not found.', status: 404 });
  });

  it('fetches notes by content item', async () => {
    responder = (call) => call.url.includes('/youtube/')
      ? json({ id: 'c1', transcript: null, summary: null, notes: [{ id: 'n1', body: 'a', start_seconds: 1 }], conversations: [] })
      : json({ detail: 'Video is not in your library.' }, 404);
    expect((await getYoutubeContent(API, 'dQw4w9WgXcQ'))?.notes).toHaveLength(1);
    responder = () => json({ detail: 'Video is not in your library.' }, 404);
    expect(await getYoutubeContent(API, 'dQw4w9WgXcQ')).toBeNull();
  });
});

describe('highlights API', () => {
  const anchor = { exact: 'the passage', prefix: 'before ', suffix: ' after' };

  it('saves a highlight with its color and text anchor (POST upserts color changes)', async () => {
    responder = () => json({ id: 'h1', selected_text: 'the passage', color: 'green', anchor_data: anchor }, 201);
    const saved = await saveHighlight(API, 'page-content', { selected_text: 'the passage', color: 'green', anchor_data: anchor });
    expect(saved).toEqual({ id: 'h1', selected_text: 'the passage', color: 'green', anchor_data: anchor });
    expect(calls[0]).toMatchObject({ url: `${API}/content/page-content/highlights`, method: 'POST', body: { selected_text: 'the passage', color: 'green', anchor_data: anchor } });
  });

  it('deletes a highlight', async () => {
    responder = () => new Response(null, { status: 204 });
    await deleteHighlight(API, 'h1');
    expect(calls[0]).toMatchObject({ method: 'DELETE', url: `${API}/content/highlights/h1` });
  });

  it('fetches highlights by content item and normalizes them', async () => {
    responder = () => json({ id: 'c', page_id: 'p', url: 'u', title: 't', extracted_text: '', text_sha256: '', summary: null, selection_summaries: [], notes: [], conversations: [],
      highlights: [
        { id: 'h1', selected_text: 'x', color: 'magenta', anchor_data: { exact: 'x', prefix: 'p'.repeat(300), suffix: '' } },
        { id: 'h2', selected_text: 'p', color: 'purple', anchor_data: null },
        { id: 'h3', selected_text: 'o', color: 'orange', anchor_data: null },
        { id: 'h4', selected_text: 'r', color: 'red', anchor_data: null },
      ] });
    const page = await getWebpage(API, 'p');
    expect(page?.highlights[0]).toMatchObject({ color: 'yellow', anchor_data: { exact: 'x', suffix: '' } });
    expect(page?.highlights[0]!.anchor_data!.prefix).toHaveLength(100);
    expect(page?.highlights.slice(1).map((h) => h.color)).toEqual(['purple', 'orange', 'red']);
  });
});

describe('highlight anchoring', () => {
  it('identifies a highlight by text plus anchor, not DOM position', () => {
    const highlight = toHighlight({ id: 'h', selected_text: 'same words', color: 'blue', anchor_data: { exact: 'same words', prefix: 'A ', suffix: '' } });
    expect(isSameHighlightTarget(highlight, 'same words', { exact: 'same words', prefix: 'A ', suffix: '' })).toBe(true);
    // Same text elsewhere on the page is a different highlight.
    expect(isSameHighlightTarget(highlight, 'same words', { exact: 'same words', prefix: 'B ', suffix: '' })).toBe(false);
  });

  it('rejects anchors without exact text', () => {
    expect(normalizeAnchor({ exact: '' })).toBeNull();
    expect(normalizeAnchor('nonsense')).toBeNull();
  });
});
