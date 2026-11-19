/**
 * Thin, typed adapter over `chrome.storage.local`.
 *
 * It owns only technical concerns (error wrapping, quota inspection). Feature
 * code decides *what* is stored and for how long.
 */

export class StorageError extends Error {
  readonly quotaExceeded: boolean;

  constructor(message: string, options?: ErrorOptions & { quotaExceeded?: boolean }) {
    super(message, options);
    this.name = 'StorageError';
    this.quotaExceeded = options?.quotaExceeded ?? false;
  }
}

/** Minimal key/value contract so cache code can be exercised without Chrome. */
export interface KeyValueStorage {
  get<T extends Record<string, unknown> = Record<string, unknown>>(keys?: string | string[] | null): Promise<T>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  getBytesInUse(keys?: string | string[] | null): Promise<number | null>;
}

/** Chrome's `storage.local` quota without the `unlimitedStorage` permission. */
export const CHROME_LOCAL_QUOTA_BYTES = 10 * 1024 * 1024;

export function isQuotaError(error: unknown): boolean {
  if (error instanceof StorageError) return error.quotaExceeded;
  const message = error instanceof Error ? error.message : String(error);
  return /quota/i.test(message);
}

function wrap(action: string, error: unknown): StorageError {
  const message = error instanceof Error ? error.message : String(error);
  return new StorageError(`Failed to ${action} chrome.storage.local: ${message}`, {
    cause: error,
    quotaExceeded: /quota/i.test(message),
  });
}

export const chromeStorage: KeyValueStorage = {
  async get<T extends Record<string, unknown> = Record<string, unknown>>(keys?: string | string[] | null): Promise<T> {
    try {
      return (keys === undefined
        ? await chrome.storage.local.get()
        : await chrome.storage.local.get(keys)) as T;
    } catch (error) {
      throw wrap('read from', error);
    }
  },

  async set(items: Record<string, unknown>): Promise<void> {
    try {
      await chrome.storage.local.set(items);
    } catch (error) {
      throw wrap('write to', error);
    }
  },

  async remove(keys: string | string[]): Promise<void> {
    try {
      await chrome.storage.local.remove(keys);
    } catch (error) {
      throw wrap('remove from', error);
    }
  },

  async getBytesInUse(keys?: string | string[] | null): Promise<number | null> {
    if (typeof chrome.storage?.local?.getBytesInUse !== 'function') return null;
    try {
      return keys === undefined
        ? await chrome.storage.local.getBytesInUse()
        : await chrome.storage.local.getBytesInUse(keys);
    } catch {
      // Quota inspection is advisory; callers fall back to their own estimates.
      return null;
    }
  },
};
