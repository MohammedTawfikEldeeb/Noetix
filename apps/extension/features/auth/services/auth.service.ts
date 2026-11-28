import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { AUTH_STORAGE_KEY } from '../session/auth-handoff';
import type { OAuthOptions } from '../types/auth.types';

export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
export const supabaseConfigured = Boolean(supabaseUrl && supabasePublishableKey);
export const configuredApiBase = ((import.meta.env.VITE_NOETIX_API_BASE as string | undefined) || 'http://127.0.0.1:8000/api/v1').replace(/\/$/, '');

const storageAccess = chrome.storage?.local?.setAccessLevel
  ? chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => undefined)
  : Promise.resolve();

const storageMirror = new Map<string, string | null>();
chrome.storage?.onChanged?.addListener?.((changes, area) => {
  if (area !== 'local') return;
  for (const [key, change] of Object.entries(changes)) {
    if (typeof change.newValue === 'string') storageMirror.set(key, change.newValue);
    // Chrome leaves `newValue` out of a removal: without this another page's sign-out went unseen.
    else if (change.newValue === undefined) storageMirror.set(key, null);
  }
});

const extensionStorage = {
  getItem: async (key: string) => {
    if (storageMirror.has(key)) return storageMirror.get(key) ?? null;
    await storageAccess;
    const stored = await chrome.storage.local.get(key);
    const value = typeof stored[key] === 'string' ? (stored[key] as string) : null;
    storageMirror.set(key, value);
    return value;
  },
  setItem: async (key: string, value: string) => {
    storageMirror.set(key, value);
    await storageAccess;
    await chrome.storage.local.set({ [key]: value });
  },
  removeItem: async (key: string) => {
    storageMirror.set(key, null);
    await storageAccess;
    await chrome.storage.local.remove(key);
  },
};

export const supabase: SupabaseClient = createClient(
  supabaseUrl || 'http://127.0.0.1:54321',
  supabasePublishableKey || 'missing-publishable-key',
  {
    auth: {
      storage: extensionStorage,
      storageKey: AUTH_STORAGE_KEY,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
  },
);

export async function getApiBase(): Promise<string> {
  const { apiBase } = await chrome.storage.local.get({ apiBase: configuredApiBase });
  return String(apiBase).replace(/\/$/, '');
}

export async function hasOriginPermission(url: string): Promise<boolean> {
  return chrome.permissions.contains({ origins: [`${new URL(url).origin}/*`] });
}

export async function ensureOriginPermission(url: string): Promise<void> {
  const origin = `${new URL(url).origin}/*`;
  if (await chrome.permissions.contains({ origins: [origin] })) return;
  const granted = await chrome.permissions.request({ origins: [origin] });
  if (!granted) throw new Error(`Allow access to ${new URL(url).host} in the extension permission prompt.`);
}

function launchWebAuthFlow(url: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    chrome.identity.launchWebAuthFlow({ url, interactive: true }, (redirectedTo) => {
      const error = chrome.runtime.lastError;
      if (error || !redirectedTo) {
        reject(new Error(error?.message || 'Sign-in was cancelled.'));
        return;
      }
      resolve(redirectedTo);
    });
  });
}

export async function oauthWithProvider(provider: 'google', options: OAuthOptions = {}): Promise<Session> {
  if (!supabaseConfigured || !supabaseUrl) {
    throw new Error('Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in apps/extension/.env, then rebuild the extension.');
  }
  const apiBase = await getApiBase();
  await ensureOriginPermission(apiBase);
  await ensureOriginPermission(supabaseUrl);
  const redirectTo = chrome.identity.getRedirectURL();
  const authResult = options.link
    ? await supabase.auth.linkIdentity({
        provider,
        options: { redirectTo, skipBrowserRedirect: true },
      })
    : await supabase.auth.signInWithOAuth({
        provider,
        options: { redirectTo, skipBrowserRedirect: true },
      });
  if (authResult.error) throw authResult.error;
  const authorizeUrl = authResult.data.url;
  if (!authorizeUrl) throw new Error(`Could not start ${provider} sign-in.`);
  const callbackUrl = new URL(await launchWebAuthFlow(authorizeUrl));
  const callbackError = callbackUrl.searchParams.get('error_description') || callbackUrl.searchParams.get('error');
  if (callbackError) throw new Error(callbackError);
  const code = callbackUrl.searchParams.get('code');
  let session: Session | null = null;
  if (code) {
    const result = await supabase.auth.exchangeCodeForSession(code);
    if (result.error) throw result.error;
    session = result.data.session;
  } else {
    const fragment = new URLSearchParams(callbackUrl.hash.replace(/^#/, ''));
    const accessToken = fragment.get('access_token');
    const refreshToken = fragment.get('refresh_token');
    if (!accessToken || !refreshToken) throw new Error('The provider returned an incomplete sign-in response.');
    const result = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
    if (result.error) throw result.error;
    session = result.data.session;
  }
  if (!session) throw new Error('Sign-in did not create a session.');
  return session;
}

let refreshInFlight: Promise<Session | null> | null = null;

/**
 * One token refresh shared by every caller. Supabase rotates the refresh token on each use, so
 * several requests that hit a 401 together and each refreshed on their own would race: the
 * first wins, the rest present a spent refresh token, fail, and sign the user out.
 */
function refreshSessionOnce(): Promise<Session | null> {
  refreshInFlight ??= supabase.auth.refreshSession()
    .then((result) => {
      if (!result.error) return result.data.session;
      if (isTemporary(result.error)) throw new Error(REFRESH_UNAVAILABLE);
      return null;
    }, () => { throw new Error(REFRESH_UNAVAILABLE); })
    .finally(() => { refreshInFlight = null; });
  return refreshInFlight;
}

const REFRESH_UNAVAILABLE = 'Could not reach the sign-in service. Check your connection and try again.';

/** A refresh that could not be answered (offline, waking up, rate limit, server error) says nothing about the session. */
function isTemporary(error: { name?: string; status?: number }): boolean {
  return error.name === 'AuthRetryableFetchError' || error.status === 429 || (error.status ?? 0) >= 500;
}

/** `null` means the session is over; a temporary failure throws and keeps the user signed in.
 *  A session newer than the token that was just rejected: one another request already refreshed, else a fresh one. */
async function sessionAfterRejected(rejectedToken: string): Promise<Session | null> {
  const { data: { session } } = await supabase.auth.getSession();
  if (session && session.access_token !== rejectedToken) return session;
  return refreshSessionOnce();
}

async function fetchWithSession(apiBase: string, path: string, init: RequestInit, session: Session): Promise<Response> {
  const url = `${apiBase.replace(/\/$/, '')}${path}`;
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${session.access_token}`);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(url, { ...init, headers });
  if (response.status !== 401) return response;

  const refreshed = await sessionAfterRejected(session.access_token);
  if (!refreshed) {
    await supabase.auth.signOut({ scope: 'local' });
    throw new Error('Your session expired. Sign in again.');
  }
  headers.set('Authorization', `Bearer ${refreshed.access_token}`);
  const retried = await fetch(url, { ...init, headers });
  if (retried.status === 401) {
    await supabase.auth.signOut({ scope: 'local' });
    throw new Error('Your session is no longer valid. Sign in again.');
  }
  return retried;
}

export async function authenticatedFetch(apiBase: string, path: string, init: RequestInit = {}): Promise<Response> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Sign in to continue.');
  return fetchWithSession(apiBase, path, init, session);
}

export async function apiFetch(apiBase: string, path: string, init: RequestInit = {}): Promise<Response> {
  const { data: { session } } = await supabase.auth.getSession();
  if (session) return fetchWithSession(apiBase, path, init, session);
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return fetch(`${apiBase.replace(/\/$/, '')}${path}`, { ...init, headers });
}
