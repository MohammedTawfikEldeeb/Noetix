import { useEffect } from 'react';
import type { Session } from '@supabase/supabase-js';
import { getApiBase } from './PreferencesPage';
import { extensionId } from './shared';

declare global {
  interface Window {
    chrome?: { runtime?: { sendMessage: (extensionId: string, message: unknown) => Promise<unknown> } };
  }
}

type Reply = { ok?: boolean; needsSession?: boolean; error?: string } | undefined;

/** A one-time code the extension exchanges for its own session. */
async function requestSignInCode(session: Session): Promise<string> {
  const response = await fetch(`${getApiBase()}/auth/extension-session`, { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` } });
  const body = (await response.json().catch(() => null)) as { token_hash?: string; detail?: string } | null;
  if (!response.ok || !body?.token_hash) throw new Error(body?.detail || `Could not create the extension sign-in (${response.status}).`);
  return body.token_hash;
}

let connecting: { userId: string; done: Promise<void> } | null = null;

export type ConnectExtensionOptions = {
  /** Ask the extension to focus the tab that started this flow and close this hand-off tab. */
  returnToOrigin?: boolean;
};

/**
 * Signs the extension in to this account, with a session of its own. The website's tokens are
 * never sent: sharing them got the session revoked once both sides had refreshed it.
 * Callers that overlap share one attempt, because a newer code cancels the one before it.
 */
export function connectExtension(session: Session, options: ConnectExtensionOptions = {}): Promise<void> {
  if (connecting?.userId !== session.user.id) {
    const attempt = {
      userId: session.user.id,
      done: connectOnce(session, options).finally(() => { if (connecting === attempt) connecting = null; }),
    };
    connecting = attempt;
  }
  return connecting.done;
}

async function connectOnce(session: Session, options: ConnectExtensionOptions): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  if (!extensionId) throw new Error('The extension ID is not configured. Set VITE_CHROME_EXTENSION_ID in apps/web/.env.development (or .env.production) and restart the website.');
  if (!window.chrome?.runtime?.sendMessage) throw new Error('This page cannot message Chrome extensions. Open Noetix in Chrome or Edge and retry.');
  const tokenHash = await requestSignInCode(session);
  let reply: Reply;
  try {
    reply = (await window.chrome.runtime.sendMessage(extensionId, {
      type: 'NOETIX_AUTH_SUCCESS', tokenHash,
      destination: params.get('destination'), contentType: params.get('contentType'),
      returnToOrigin: options.returnToOrigin === true,
    })) as Reply;
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : '';
    throw new Error(`Could not connect to the configured extension (${extensionId}). Check the installed extension ID and allow ${window.location.origin} in externally_connectable, then rebuild and reload the extension.${message ? ` Browser detail: ${message}` : ''}`);
  }
  if (reply?.ok !== true) throw new Error(reply?.error || 'The extension rejected the sign-in. Reload the extension and try again.');
}

/** Pushes the latest Notion connection state to the extension and optionally returns to the origin tab. */
export async function notifyExtensionNotionStatus(
  userId: string,
  notion: { connected: boolean; workspace_name?: string },
  returnToOrigin = false,
): Promise<void> {
  if (!extensionId || !window.chrome?.runtime?.sendMessage) return;
  try {
    await window.chrome.runtime.sendMessage(extensionId, {
      type: 'NOETIX_NOTION_STATUS_CHANGED',
      userId,
      notion,
      returnToOrigin,
    });
  } catch {
    // Extension may not be installed or listening; website flow still succeeds.
  }
}

const RETRY_AFTER_MS = 60_000;
/** Kept in the tab's storage so that reloading does not retry at once and use up the server's limit. */
const FAILED_AT_KEY = 'noetix.extensionConnectFailedAt';
let syncing = false;

const failedRecently = () => Date.now() - Number(sessionStorage.getItem(FAILED_AT_KEY) || 0) < RETRY_AFTER_MS;

/**
 * Connects an installed, signed-out extension without being asked. The page shows nothing
 * either way, so every outcome is logged: otherwise a failure cannot be told from "not needed".
 */
async function syncExtension(session: Session): Promise<void> {
  if (syncing || !extensionId || !window.chrome?.runtime?.sendMessage || failedRecently()) return;
  syncing = true;
  try {
    const signedInAt = Date.parse(session.user.last_sign_in_at || '') || 0;
    let reply: Reply;
    try {
      reply = (await window.chrome.runtime.sendMessage(extensionId, { type: 'NOETIX_AUTH_STATUS', signedInAt })) as Reply;
    } catch (cause) {
      console.warn(`[Noetix] No extension answered at ${extensionId}:`, cause instanceof Error ? cause.message : cause);
      return;
    }
    if (reply?.ok !== true) {
      console.warn('[Noetix] The extension did not understand the sign-in check. It is running old code: reload it in chrome://extensions, then reload this page.');
    } else if (!reply.needsSession) {
      console.info('[Noetix] The extension needs no sign-in: it is already signed in, or you signed out of it after signing in here.');
    } else {
      await connectExtension(session);
      sessionStorage.removeItem(FAILED_AT_KEY);
      console.info('[Noetix] Signed the extension in.');
    }
  } catch (error) {
    sessionStorage.setItem(FAILED_AT_KEY, String(Date.now()));
    console.warn('[Noetix] Could not sign the extension in:', error instanceof Error ? error.message : error);
  } finally {
    syncing = false;
  }
}

/**
 * Keeps "signed in here" true for the extension too: checked when the account loads and
 * whenever the tab comes back into view. `enabled` is off on the sign-in page, which either
 * connects the extension itself (hand-off) or redirects at once, abandoning a request midway.
 */
export function useExtensionSync(session: Session | null, enabled: boolean): void {
  useEffect(() => {
    if (!session || !enabled) return;
    const sync = () => { if (document.visibilityState === 'visible') void syncExtension(session); };
    sync();
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('focus', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('focus', sync);
    };
  }, [session?.access_token, enabled]);
}
