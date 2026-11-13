import { beforeEach, describe, expect, it, vi } from 'vitest';
import { oauthWithProvider, supabase } from '../entrypoints/sidepanel/auth';

const mockSession = { access_token: 'supabase-access-token', refresh_token: 'supabase-refresh-token' };

function installChromeMock(callbackUrl: string) {
  (globalThis as any).chrome = {
    storage: { local: { get: vi.fn(async (defaults: Record<string, unknown>) => defaults), setAccessLevel: vi.fn(async () => undefined) } },
    permissions: { contains: vi.fn(async () => true), request: vi.fn(async () => true) },
    identity: {
      getRedirectURL: vi.fn(() => 'https://test-extension.chromiumapp.org/'),
      launchWebAuthFlow: vi.fn((_options: unknown, callback: (url: string) => void) => callback(callbackUrl)),
    },
    runtime: { lastError: undefined },
  };
}

describe('Supabase social sign-in', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    installChromeMock('https://test-extension.chromiumapp.org/?code=oauth-code');
  });

  it.each(['google', 'apple'] as const)('completes the %s OAuth callback and exchanges its PKCE code', async (provider) => {
    installChromeMock('https://test-extension.chromiumapp.org/?code=oauth-code');
    const startOAuth = vi.spyOn(supabase.auth, 'signInWithOAuth').mockResolvedValue({
      data: { provider, url: 'https://noetix-test.supabase.co/auth/v1/authorize?provider=' + provider },
      error: null,
    } as never);
    const exchange = vi.spyOn(supabase.auth, 'exchangeCodeForSession').mockResolvedValue({
      data: { user: null, session: mockSession },
      error: null,
    } as never);

    const session = await oauthWithProvider(provider);

    expect(session).toEqual(mockSession);
    expect(startOAuth).toHaveBeenCalledWith(expect.objectContaining({
      provider,
      options: expect.objectContaining({
        redirectTo: 'https://test-extension.chromiumapp.org/',
        skipBrowserRedirect: true,
      }),
    }));
    expect(exchange).toHaveBeenCalledWith('oauth-code');
  });

  it('rejects a denied provider callback without creating a session', async () => {
    installChromeMock('https://test-extension.chromiumapp.org/?error=access_denied');
    vi.spyOn(supabase.auth, 'signInWithOAuth').mockResolvedValue({
      data: { provider: 'google', url: 'https://noetix-test.supabase.co/auth/v1/authorize?provider=google' },
      error: null,
    } as never);
    const exchange = vi.spyOn(supabase.auth, 'exchangeCodeForSession');

    await expect(oauthWithProvider('google')).rejects.toThrow('access_denied');
    expect(exchange).not.toHaveBeenCalled();
  });
});
