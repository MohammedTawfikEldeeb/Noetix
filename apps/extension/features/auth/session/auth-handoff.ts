import { isRecord } from '../../../shared/utils/guards';

/**
 * Hand-off of a session created on the Noetix website to the extension.
 *
 * The website sends tokens to the background (`NOETIX_AUTH_SUCCESS`, origin
 * checked); the side panel consumes them once into the Supabase client.
 * While in flight they live in `chrome.storage.session`: memory-only, cleared
 * with the browser, and not readable by content scripts. Earlier releases used
 * `storage.local`, which is still read once for compatibility, then removed.
 *
 * This module has no Supabase dependency so the background can import it.
 */

export const PENDING_AUTH_SESSION_KEY = 'pendingAuthSession';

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

export async function storePendingAuthSession(session: PendingAuthSession): Promise<void> {
  await chrome.storage.session.set({ [PENDING_AUTH_SESSION_KEY]: session });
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
