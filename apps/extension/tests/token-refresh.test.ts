import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiFetch, authenticatedFetch, supabase } from '../features/auth/services/auth.service';

const API = 'https://api.test/api/v1';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('token refresh', () => {
  it('shares one refresh between requests that hit a 401 together', async () => {
    let current = { access_token: 'old-token' };
    vi.spyOn(supabase.auth, 'getSession').mockImplementation(async () => ({ data: { session: current }, error: null }) as never);
    const refresh = vi.spyOn(supabase.auth, 'refreshSession').mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      current = { access_token: 'new-token' };
      return { data: { session: current }, error: null } as never;
    });
    const signOut = vi.spyOn(supabase.auth, 'signOut').mockResolvedValue({ error: null } as never);
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit = {}) => (
      new Headers(init.headers).get('Authorization') === 'Bearer new-token' ? new Response('{}', { status: 200 }) : new Response('{}', { status: 401 })
    )));

    const responses = await Promise.all([1, 2, 3, 4].map(() => authenticatedFetch(API, '/models')));

    expect(responses.every((response) => response.status === 200)).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(signOut).not.toHaveBeenCalled();
  });

  it('reuses a session another request already refreshed instead of refreshing again', async () => {
    let calls = 0;
    // The request goes out with the old token; by the time its 401 comes back, a newer one is stored.
    vi.spyOn(supabase.auth, 'getSession').mockImplementation(async () => {
      calls += 1;
      return { data: { session: { access_token: calls === 1 ? 'old-token' : 'new-token' } }, error: null } as never;
    });
    const refresh = vi.spyOn(supabase.auth, 'refreshSession');
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit = {}) => (
      new Response('{}', { status: new Headers(init.headers).get('Authorization') === 'Bearer new-token' ? 200 : 401 })
    )));

    expect((await authenticatedFetch(API, '/models')).status).toBe(200);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('signs out locally when the refresh fails', async () => {
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({ data: { session: { access_token: 'old-token' } }, error: null } as never);
    vi.spyOn(supabase.auth, 'refreshSession').mockResolvedValue({ data: { session: null }, error: new Error('expired') } as never);
    const signOut = vi.spyOn(supabase.auth, 'signOut').mockResolvedValue({ error: null } as never);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));

    await expect(authenticatedFetch(API, '/models')).rejects.toThrow('Your session expired. Sign in again.');
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('reads the Supabase session only once per signed-in apiFetch call', async () => {
    const getSession = vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({
      data: { session: { access_token: 'valid-token' } },
      error: null,
    } as never);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));

    const response = await apiFetch(API, '/summaries/stream', { method: 'POST', body: '{}' });
    expect(response.status).toBe(200);
    expect(getSession).toHaveBeenCalledTimes(1);
  });
});
