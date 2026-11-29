import { isRecord } from '../../../shared/utils/guards';

/**
 * Connecting the extension to the account signed in on the Noetix website.
 *
 * The website sends a one-time code (`NOETIX_AUTH_SUCCESS`, origin checked). The background
 * exchanges it at once for the extension's **own** Supabase session. The two must never share
 * one: refresh tokens are single use, so a shared session gets revoked as soon as both sides
 * refresh it. The new tokens wait in `chrome.storage.session` (memory-only, cleared with the
 * browser, not readable by content scripts) until the side panel moves them into the Supabase
 * client. Earlier releases used `storage.local`, which is still read once, then removed.
 *
 * This module has no Supabase dependency so the background can import it.
 */

export const PENDING_AUTH_SESSION_KEY = 'pendingAuthSession';
/** When the user last signed out from the extension itself. */
export const SIGNED_OUT_AT_KEY = 'noetix.signedOutAt';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

/** Where the Supabase client keeps the session (supabase-js's default name, stated so the background can read it). */
export const AUTH_STORAGE_KEY = `sb-${new URL(supabaseUrl || 'http://127.0.0.1:54321').hostname.split('.')[0]}-auth-token`;

export type PendingAuthSession = {
  accessToken: string;
  refreshToken: string;
  destination: string | null;
  contentType: string | null;
};

export function parsePendingAuthSession(value: unknown): PendingAuthSession | null {
  if (!isRecord(value) || typeof value.accessToken !== 'string' || typeof value.refreshToken !== 'string') return null;
  return {
    accessToken: value.accessToken,
    refreshToken: value.refreshToken,
    destination: typeof value.destination === 'string' ? value.destination : null,
    contentType: typeof value.contentType === 'string' ? value.contentType : null,
  };
}

/** Trades the website's one-time code for a session that belongs to the extension alone. */
export async function exchangeSignInCode(tokenHash: string): Promise<{ accessToken: string; refreshToken: string }> {
  if (!supabaseUrl || !supabasePublishableKey) throw new Error('Sign-in is not configured in this extension build.');
  const response = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/verify`, {
    method: 'POST',
    headers: { apikey: supabasePublishableKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'email', token_hash: tokenHash }),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok || !isRecord(body) || typeof body.access_token !== 'string' || typeof body.refresh_token !== 'string') {
    const detail = isRecord(body)
      ? (typeof body.msg === 'string' && body.msg) || (typeof body.error_description === 'string' && body.error_description) || (typeof body.error_code === 'string' && body.error_code) || ''
      : '';
    throw new Error(detail ? `The sign-in code was not accepted (${response.status}: ${detail}).` : `The sign-in code was not accepted (${response.status}).`);
  }
  return { accessToken: body.access_token, refreshToken: body.refresh_token };
}

export async function storePendingAuthSession(session: PendingAuthSession): Promise<void> {
  await chrome.storage.session.set({ [PENDING_AUTH_SESSION_KEY]: session });
  await chrome.storage.local.remove(SIGNED_OUT_AT_KEY);
}

/** Reads the pending hand-off from session storage, falling back to the legacy local key. */
export async function readPendingAuthSession(): Promise<PendingAuthSession | null> {
  const [fromSession, fromLocal] = await Promise.all([
    chrome.storage.session.get(PENDING_AUTH_SESSION_KEY),
    chrome.storage.local.get(PENDING_AUTH_SESSION_KEY),
  ]);
  return parsePendingAuthSession(fromSession[PENDING_AUTH_SESSION_KEY]) ?? parsePendingAuthSession(fromLocal[PENDING_AUTH_SESSION_KEY]);
}

export async function clearPendingAuthSession(): Promise<void> {
  await Promise.all([
    chrome.storage.session.remove(PENDING_AUTH_SESSION_KEY),
    chrome.storage.local.remove(PENDING_AUTH_SESSION_KEY),
  ]);
}

/** Records a sign-out the user chose, so an older website sign-in does not undo it. */
export async function rememberUserSignOut(): Promise<void> {
  await clearPendingAuthSession();
  await chrome.storage.local.set({ [SIGNED_OUT_AT_KEY]: Date.now() });
}

/**
 * Whether the website, signed in since `webSignedInAt`, should connect the extension without
 * being asked: only when the extension has no session, and the user did not sign out of the
 * extension after that website sign-in.
 */
export async function needsWebsiteSession(webSignedInAt: number): Promise<boolean> {
  const [local, pending] = await Promise.all([
    chrome.storage.local.get([AUTH_STORAGE_KEY, SIGNED_OUT_AT_KEY]),
    readPendingAuthSession(),
  ]);
  if (local[AUTH_STORAGE_KEY] || pending) return false;
  const signedOutAt = local[SIGNED_OUT_AT_KEY];
  return typeof signedOutAt !== 'number' || webSignedInAt > signedOutAt;
}
