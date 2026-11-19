import type { KeyValueStorage } from '../../infrastructure/storage/chrome-storage';

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * In-memory `chrome.storage.local` stand-in with failure injection and
 * write accounting. Values are deep-cloned like Chrome's structured storage.
 */
export class MemoryStorage implements KeyValueStorage {
  data: Record<string, unknown> = {};
  setCalls: Array<Record<string, unknown>> = [];
  /** Throw this error from the next N `set` calls. */
  failNextSets = 0;
  failure: Error = new Error('QUOTA_BYTES quota exceeded');
  /** Return `null` (unsupported) from getBytesInUse. */
  bytesInUseSupported = true;

  constructor(initial: Record<string, unknown> = {}) {
    this.data = clone(initial);
  }

  async get<T extends Record<string, unknown> = Record<string, unknown>>(keys?: string | string[] | null): Promise<T> {
    if (keys === null || keys === undefined) return clone(this.data) as T;
    const list = Array.isArray(keys) ? keys : [keys];
    const result: Record<string, unknown> = {};
    for (const key of list) if (key in this.data) result[key] = clone(this.data[key]);
    return result as T;
  }

  /** Throw `failure` for every `set` this predicate matches. */
  failWhen: ((items: Record<string, unknown>) => boolean) | null = null;

  async set(items: Record<string, unknown>): Promise<void> {
    if (this.failWhen?.(items)) throw this.failure;
    if (this.failNextSets > 0) {
      this.failNextSets -= 1;
      throw this.failure;
    }
    this.setCalls.push(clone(items));
    for (const [key, value] of Object.entries(items)) this.data[key] = clone(value);
  }

  async remove(keys: string | string[]): Promise<void> {
    for (const key of Array.isArray(keys) ? keys : [keys]) delete this.data[key];
  }

  async getBytesInUse(): Promise<number | null> {
    return this.bytesInUseSupported ? new TextEncoder().encode(JSON.stringify(this.data)).length : null;
  }

  keys(prefix = ''): string[] {
    return Object.keys(this.data).filter((key) => key.startsWith(prefix)).sort();
  }
}

type Listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;

/**
 * Installs a `chrome` global whose `storage.local`/`storage.session` are backed
 * by MemoryStorage instances and which fires `storage.onChanged`.
 */
export function installChromeStorage(local = new MemoryStorage(), session = new MemoryStorage()) {
  const listeners = new Set<Listener>();
  const area = (store: MemoryStorage, name: string) => ({
    get: async (keys?: string | string[] | Record<string, unknown> | null) => {
      if (keys && typeof keys === 'object' && !Array.isArray(keys)) {
        const stored = await store.get(Object.keys(keys));
        return { ...keys, ...stored };
      }
      return store.get(keys as string | string[] | null | undefined);
    },
    set: async (items: Record<string, unknown>) => {
      const before = await store.get(Object.keys(items));
      await store.set(items);
      const changes = Object.fromEntries(Object.entries(items).map(([key, value]) => [key, { oldValue: before[key], newValue: clone(value) }]));
      for (const listener of listeners) listener(changes, name);
    },
    remove: async (keys: string | string[]) => store.remove(keys),
    getBytesInUse: async () => store.getBytesInUse(),
    setAccessLevel: async () => undefined,
  });
  const chromeMock = {
    storage: {
      local: area(local, 'local'),
      session: area(session, 'session'),
      onChanged: { addListener: (listener: Listener) => listeners.add(listener), removeListener: (listener: Listener) => listeners.delete(listener) },
    },
    permissions: { contains: async () => true, request: async () => true },
    runtime: { lastError: undefined as { message?: string } | undefined, sendMessage: () => undefined },
  };
  (globalThis as unknown as { chrome: unknown }).chrome = chromeMock;
  return { local, session, chrome: chromeMock };
}
