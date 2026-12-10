import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import type { Preferences } from './api';
import { apiBase } from './supabase';

declare global {
  interface Window {
    chrome?: { runtime?: { sendMessage: (extensionId: string, message: unknown) => Promise<unknown> } };
  }
}

const DEV_EXTENSION_ID_KEY = 'noetix_extension_id';
const EXTENSION_ID_PATTERN = /^[a-p]{32}$/;

/**
 * Chrome Web Store and Edge Add-ons IDs; Edge can run either copy, so both are tried.
 * In development mode only, also accepts an unpacked ID stored in localStorage.
 */
export function extensionIds(preferred?: string): string[] {
  const chromeId = import.meta.env.VITE_CHROME_EXTENSION_ID as string | undefined;
  const edgeId = import.meta.env.VITE_EDGE_EXTENSION_ID as string | undefined;
  let devLocalId: string | undefined;
  if (import.meta.env.DEV && typeof localStorage !== 'undefined') {
    try {
      const candidate = localStorage.getItem(DEV_EXTENSION_ID_KEY)?.trim();
      if (candidate && EXTENSION_ID_PATTERN.test(candidate)) devLocalId = candidate;
    } catch {
      /* ignore storage errors */
    }
  }
  const inEdge = typeof navigator !== 'undefined' && navigator.userAgent.includes('Edg/');
  const ordered = [preferred, ...(inEdge ? [edgeId, chromeId] : [chromeId, edgeId]), devLocalId];
  return [...new Set(ordered.filter((id): id is string => Boolean(id)))];
}

/** Firefox has no `externally_connectable`: the extension marks the page and relays postMessage. */
export const hasExtensionBridge = () =>
  typeof document !== 'undefined' && document.documentElement.dataset.noetixBridge === '1';

const BRIDGE_TIMEOUT_MS = 15_000;

function sendThroughBridge(message: unknown): Promise<unknown> {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve, reject) => {
    const finish = (settle: () => void) => {
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      settle();
    };
    const timer = window.setTimeout(() => finish(() => reject(new Error('The Noetix extension did not answer.'))), BRIDGE_TIMEOUT_MS);
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { source?: unknown; id?: unknown; reply?: unknown; error?: unknown } | null;
      if (event.source !== window || event.origin !== window.location.origin || data?.source !== 'noetix-extension' || data.id !== id) return;
      finish(() => (typeof data.error === 'string' ? reject(new Error(data.error)) : resolve(data.reply)));
    };
    window.addEventListener('message', onMessage);
    window.postMessage({ source: 'noetix-web', id, message }, window.location.origin);
  });
}

export const canMessageExtension = (preferred?: string) =>
  hasExtensionBridge() || (extensionIds(preferred).length > 0 && Boolean(window.chrome?.runtime?.sendMessage));

/** Resolves with the reply of the first installed ID; rejects when none can be reached. */
export async function sendToExtension(message: unknown, preferred?: string): Promise<unknown> {
  if (hasExtensionBridge()) return sendThroughBridge(message);
  const send = window.chrome?.runtime?.sendMessage;
  if (!send) throw new Error('This page cannot reach the Noetix extension.');
  let failure: unknown = new Error('No extension ID is configured.');
  for (const id of extensionIds(preferred)) {
    try {
      return await Promise.resolve(send.call(window.chrome!.runtime, id, message));
    } catch (cause) {
      failure = cause;
    }
  }
  throw failure;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => window.setTimeout(() => reject(new Error('timeout')), ms))]);
}

/** True when the Noetix extension answers a status ping from this page. */
export async function extensionInstalled(): Promise<boolean> {
  if (hasExtensionBridge()) return true;
  const send = window.chrome?.runtime?.sendMessage;
  if (!send) return false;
  for (const id of extensionIds()) {
    try {
      await withTimeout(Promise.resolve(send.call(window.chrome!.runtime, id, { type: 'NOETIX_AUTH_STATUS' })), 1500);
      return true;
    } catch {
      /* not this id */
    }
  }
  return false;
}

/** Checks now and every few seconds, so the page updates once the extension is added. */
export function useExtensionInstalled(): boolean | null {
  const [installed, setInstalled] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    const check = () => extensionInstalled().then((v) => { if (alive) setInstalled(v); });
    void check();
    const t = window.setInterval(() => { if (!document.hidden) void check(); }, 4000);
    return () => { alive = false; window.clearInterval(t); };
  }, []);
  return installed;
}

type ExtensionReply = { ok?: boolean; needsSession?: boolean; error?: string } | undefined;

/** A one-time code the extension exchanges for its own session. */
async function requestSignInCode(session: Session): Promise<string> {
  const response = await fetch(`${apiBase()}/auth/extension-session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  const body = (await response.json().catch(() => null)) as { token_hash?: string; detail?: string } | null;
  if (!response.ok || !body?.token_hash) {
    throw new Error(body?.detail || `Could not create the extension sign-in (${response.status}).`);
  }
  return body.token_hash;
}

let connecting: { userId: string; done: Promise<void> } | null = null;

export type ConnectExtensionOptions = {
  /** Ask the extension to focus the tab that started this flow and close this hand-off tab. */
  returnToOrigin?: boolean;
};

/**
 * Signs the extension in to this account, with a session of its own.
 * Callers that overlap share one attempt, because a newer code cancels the one before it.
 */
export function connectExtension(session: Session, options: ConnectExtensionOptions = {}): Promise<void> {
  if (connecting?.userId !== session.user.id) {
    const attempt = {
      userId: session.user.id,
      done: connectOnce(session, options).finally(() => {
        if (connecting === attempt) connecting = null;
      }),
    };
    connecting = attempt;
  }
  return connecting.done;
}

async function connectOnce(session: Session, options: ConnectExtensionOptions): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const ids = extensionIds();
  if (!hasExtensionBridge()) {
    if (!ids.length) {
      throw new Error('The extension ID is not configured. Set VITE_CHROME_EXTENSION_ID and rebuild the site.');
    }
    if (!window.chrome?.runtime?.sendMessage) {
      throw new Error('This page cannot reach the Noetix extension. Install it in Chrome, Edge or Firefox, then reload this page.');
    }
  }
  const tokenHash = await requestSignInCode(session);
  let reply: ExtensionReply;
  try {
    reply = (await sendToExtension({
      type: 'NOETIX_AUTH_SUCCESS',
      tokenHash,
      destination: params.get('destination'),
      contentType: params.get('contentType'),
      returnToOrigin: options.returnToOrigin === true,
    })) as ExtensionReply;
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : '';
    throw new Error(
      `Could not connect to the configured extension (${ids.join(', ')}). Check the installed extension ID and allow ${window.location.origin} in externally_connectable, then reload the extension.${message ? ` Browser detail: ${message}` : ''}`,
    );
  }
  if (reply?.ok !== true) {
    throw new Error(reply?.error || 'The extension rejected the sign-in. Reload the extension and try again.');
  }
}

/** Pushes the latest Notion connection state to the extension and optionally returns to the origin tab. */
export async function notifyExtensionNotionStatus(
  userId: string,
  notion: { connected: boolean; workspace_name?: string | null },
  returnToOrigin = false,
): Promise<void> {
  if (!canMessageExtension()) return;
  try {
    await sendToExtension({
      type: 'NOETIX_NOTION_STATUS_CHANGED',
      userId,
      notion: {
        connected: notion.connected,
        ...(notion.workspace_name ? { workspace_name: notion.workspace_name } : {}),
      },
      returnToOrigin,
    });
  } catch {
    // Extension may not be installed or listening; website flow still succeeds.
  }
}

/** Pushes updated preferences to the extension so both clients stay in sync. */
export async function notifyExtensionPreferences(userId: string, preferences: Preferences): Promise<void> {
  if (!canMessageExtension()) return;
  try {
    await sendToExtension({
      type: 'NOETIX_PREFERENCES_UPDATED',
      userId,
      preferences,
    });
  } catch {
    // Extension may not be installed or listening; website save still succeeds.
  }
}

const RETRY_AFTER_MS = 60_000;
/** Kept in the tab's storage so that reloading does not retry at once and use up the server's limit. */
const FAILED_AT_KEY = 'noetix.extensionConnectFailedAt';
let syncing = false;

function failedRecently(): boolean {
  try {
    return Date.now() - Number(sessionStorage.getItem(FAILED_AT_KEY) || 0) < RETRY_AFTER_MS;
  } catch {
    return false;
  }
}

/** Connects an installed, signed-out extension without being asked. */
async function syncExtension(session: Session): Promise<void> {
  if (syncing || !canMessageExtension() || failedRecently()) return;
  syncing = true;
  try {
    const signedInAt = Date.parse(session.user.last_sign_in_at || '') || 0;
    let reply: ExtensionReply;
    try {
      reply = (await sendToExtension({ type: 'NOETIX_AUTH_STATUS', signedInAt })) as ExtensionReply;
    } catch {
      return;
    }
    if (reply?.ok === true && reply.needsSession) {
      await connectExtension(session);
      try {
        sessionStorage.removeItem(FAILED_AT_KEY);
      } catch {
        /* ignore */
      }
    }
  } catch (error) {
    try {
      sessionStorage.setItem(FAILED_AT_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
    console.warn('[Noetix] Could not sign the extension in:', error instanceof Error ? error.message : error);
  } finally {
    syncing = false;
  }
}

/**
 * Keeps "signed in here" true for the extension too: checked when the account loads and
 * whenever the tab comes back into view. `enabled` is off on `/login`, which either handles
 * the hand-off itself or redirects away immediately.
 */
export function useExtensionSync(session: Session | null, enabled: boolean): void {
  useEffect(() => {
    if (!session || !enabled) return;
    const sync = () => {
      if (document.visibilityState === 'visible') void syncExtension(session);
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('focus', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('focus', sync);
    };
  }, [session?.access_token, enabled]);
}
