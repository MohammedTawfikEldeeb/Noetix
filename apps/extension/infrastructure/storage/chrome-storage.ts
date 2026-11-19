export class StorageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'StorageError';
  }
}

export const chromeStorage = {
  async get<T extends Record<string, unknown> = Record<string, unknown>>(
    keys?: string | string[] | Record<string, unknown> | null,
  ): Promise<T> {
    try {
      if (keys === undefined) {
        return (await chrome.storage.local.get<T>()) as T;
      }
      return (await chrome.storage.local.get<T>(keys as string | string[] | null)) as T;
    } catch (error) {
      throw new StorageError(
        `Failed to read from chrome.storage.local: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  },

  async set(items: Record<string, unknown>): Promise<void> {
    try {
      await chrome.storage.local.set(items);
    } catch (error) {
      throw new StorageError(
        `Failed to write to chrome.storage.local: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  },

  async remove(keys: string | string[]): Promise<void> {
    try {
      await chrome.storage.local.remove(keys);
    } catch (error) {
      throw new StorageError(
        `Failed to remove from chrome.storage.local: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  },

  async getBytesInUse(keys?: string | string[] | null): Promise<number | null> {
    try {
      if (typeof chrome.storage?.local?.getBytesInUse === 'function') {
        if (keys === undefined) {
          return await chrome.storage.local.getBytesInUse();
        }
        return await chrome.storage.local.getBytesInUse(keys);
      }
      return null;
    } catch {
      return null;
    }
  },
};
