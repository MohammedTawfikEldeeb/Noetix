import { afterEach, describe, expect, it, vi } from 'vitest';
import { authenticatedFetch, supabase } from '../features/auth/services/auth.service';
import {
  AUTH_STORAGE_KEY,
  needsWebsiteSession,
  PENDING_AUTH_SESSION_KEY,
  rememberUserSignOut,
  SIGNED_OUT_AT_KEY,
} from '../features/auth/session/auth-handoff';
import { getYoutubeContent } from '../features/content/services/content.api';

const API = 'https://api.test/api/v1';

function stubStorage(local: Record<string, unknown> = {}, session: Record<string, unknown> = {}) {
  const area = (data: Record<string, unknown>) => ({
    get: async (keys: string | string[]) => Object.fromEntries([keys].flat().filter((key) => key in data).map((key) => [key, data[key]])),
    set: async (values: Record<string, unknown>) => { Object.assign(data, values); },
    remove: async (key: string) => { delete data[key]; },
  });
  vi.stubGlobal('chrome', { storage: { local: area(local), session: area(session) } });
  return { local, session };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('connecting from the website', () => {
  it('asks for a session when the extension has none', async () => {
    stubStorage();
    expect(await needsWebsiteSession(1_000)).toBe(true);
  });

  it('leaves a signed-in extension, or one with a hand-off waiting, alone', async () => {
    stubStorage({ [AUTH_STORAGE_KEY]: '{}' });
    expect(await needsWebsiteSession(1_000)).toBe(false);
    stubStorage({}, { [PENDING_AUTH_SESSION_KEY]: { accessToken: 'a', refreshToken: 'r' } });
    expect(await needsWebsiteSession(1_000)).toBe(false);
  });

  it('respects a sign-out from the extension until the website signs in again', async () => {
    const stores = stubStorage({}, { [PENDING_AUTH_SESSION_KEY]: { accessToken: 'a', refreshToken: 'r' } });
    await rememberUserSignOut();
    const signedOutAt = stores.local[SIGNED_OUT_AT_KEY] as number;
    expect(stores.session[PENDING_AUTH_SESSION_KEY]).toBeUndefined();
    expect(await needsWebsiteSession(signedOutAt - 1)).toBe(false);
    expect(await needsWebsiteSession(signedOutAt + 1)).toBe(true);
  });
});

describe('a refresh that cannot be answered', () => {
  it.each([
    ['the network is down', Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status: 0 })],
    ['the sign-in service fails', Object.assign(new Error('oops'), { status: 503 })],
  ])('keeps the user signed in when %s', async (_case, error) => {
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({ data: { session: { access_token: 'old-token' } }, error: null } as never);
    vi.spyOn(supabase.auth, 'refreshSession').mockResolvedValue({ data: { session: null }, error } as never);
    const signOut = vi.spyOn(supabase.auth, 'signOut').mockResolvedValue({ error: null } as never);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));

    await expect(authenticatedFetch(API, '/models')).rejects.toThrow('Could not reach the sign-in service');
    expect(signOut).not.toHaveBeenCalled();
  });
});

describe('reading saved content', () => {
  it('tries again after a request that got no answer', async () => {
    vi.useFakeTimers();
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({ data: { session: { access_token: 'token' } }, error: null } as never);
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response('{}', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'saved' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = getYoutubeContent(API, 'dQw4w9WgXcQ');
    await vi.runAllTimersAsync();

    expect((await result)?.id).toBe('saved');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('reports a failure instead of calling the video unsaved', async () => {
    vi.useFakeTimers();
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({ data: { session: { access_token: 'token' } }, error: null } as never);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));

    const result = expect(getYoutubeContent(API, 'dQw4w9WgXcQ')).rejects.toThrow('Failed to fetch');
    await vi.runAllTimersAsync();
    await result;
  });
});
