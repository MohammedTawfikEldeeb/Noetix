/**
 * Synchronous in-memory mirror over `chrome.storage.local` for UI state keys.
 * Call `await initSyncKv()` once at page boot before rendering or calling `initTheme`/`initLocale`.
 * Safe in Node/Vitest where `chrome.storage.local` may be mocked or `window` may not exist.
 */

export const SYNC_KV_KEYS = [
  'noetix.v2.model',
  'noetix.v2.theme',
  'noetix.v2.locale',
  'noetix.v2.brandKit',
  'noetix.v2.highlightColor',
  'noetix.v2.welcome-seen',
  'noetix.v2.panelWidth',
] as const;

export type SyncKvKey = (typeof SYNC_KV_KEYS)[number];

const mirror = new Map<string, string>();
const listeners = new Map<string, Set<(value: string | null) => void>>();
let initialized = false;
let initPromise: Promise<void> | null = null;
let storageListenerAttached = false;

function notify(key: string, value: string | null) {
  listeners.get(key)?.forEach((fn) => fn(value));
}

function attachStorageListener() {
  if (storageListenerAttached) return;
  if (typeof chrome === 'undefined' || !chrome.storage?.onChanged?.addListener) return;
  storageListenerAttached = true;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    for (const [key, change] of Object.entries(changes)) {
      if (!(SYNC_KV_KEYS as readonly string[]).includes(key)) continue;
      if (typeof change.newValue === 'string') {
        mirror.set(key, change.newValue);
        notify(key, change.newValue);
      } else if (change.newValue === undefined) {
        mirror.delete(key);
        notify(key, null);
      }
    }
  });
}

export async function initSyncKv(): Promise<void> {
  if (initialized) return;
  if (initPromise) return initPromise;
  initPromise = (async () => {
    attachStorageListener();
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.local?.get) {
        const stored = await chrome.storage.local.get([...SYNC_KV_KEYS]);
        for (const key of SYNC_KV_KEYS) {
          const v = stored[key];
          if (typeof v === 'string') mirror.set(key, v);
        }
      }
    } catch {
      /* ignore storage errors on startup */
    }
    initialized = true;
  })().finally(() => {
    initPromise = null;
  });
  return initPromise;
}

export function getKv(key: SyncKvKey): string | null {
  return mirror.get(key) ?? null;
}

export function setKv(key: SyncKvKey, value: string): void {
  mirror.set(key, value);
  notify(key, value);
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local?.set) {
      void chrome.storage.local.set({ [key]: value }).catch(() => undefined);
    }
  } catch {
    /* ignore */
  }
}

export function removeKv(key: SyncKvKey): void {
  mirror.delete(key);
  notify(key, null);
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local?.remove) {
      void chrome.storage.local.remove(key).catch(() => undefined);
    }
  } catch {
    /* ignore */
  }
}

export function subscribeKv(key: SyncKvKey, fn: (value: string | null) => void): () => void {
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(fn);
  return () => {
    set?.delete(fn);
  };
}
