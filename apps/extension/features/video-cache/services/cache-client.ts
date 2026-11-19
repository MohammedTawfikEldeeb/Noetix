import type {
  CacheReadRequest,
  CacheRemoveUserRequest,
  CacheResponse,
  CacheWriteRequest,
} from '../../../infrastructure/messaging/message.types';
import type { CachedVideoReadResult, CachedVideoSnapshot } from '../types/cache.types';

export class CacheClientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CacheClientError';
  }
}

function sendRuntimeMessage<T>(message: unknown): Promise<CacheResponse<T>> {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(message, (response: CacheResponse<T> | undefined) => {
        const lastError = chrome.runtime.lastError;
        if (lastError) {
          reject(new CacheClientError(lastError.message || 'Failed to communicate with background cache service.'));
          return;
        }
        if (!response) {
          reject(new CacheClientError('No response received from background cache service.'));
          return;
        }
        resolve(response);
      });
    } catch (error) {
      reject(new CacheClientError(error instanceof Error ? error.message : String(error)));
    }
  });
}

export async function readCachedVideo(
  userId: string,
  videoId: string,
): Promise<CachedVideoReadResult | null> {
  const message: CacheReadRequest = {
    type: 'NOETIX_CACHE_READ',
    payload: { userId, videoId },
  };

  const response = await sendRuntimeMessage<CachedVideoReadResult | null>(message);
  if (!response.ok) {
    throw new CacheClientError(response.error || 'Failed to read from cache.');
  }
  return response.data ?? null;
}

export async function writeCachedVideo(
  userId: string,
  snapshot: CachedVideoSnapshot,
): Promise<void> {
  const message: CacheWriteRequest = {
    type: 'NOETIX_CACHE_WRITE',
    payload: { userId, snapshot },
  };

  const response = await sendRuntimeMessage<void>(message);
  if (!response.ok) {
    throw new CacheClientError(response.error || 'Failed to write to cache.');
  }
}

export async function removeCachedUser(userId: string): Promise<void> {
  const message: CacheRemoveUserRequest = {
    type: 'NOETIX_CACHE_REMOVE_USER',
    payload: { userId },
  };

  const response = await sendRuntimeMessage<void>(message);
  if (!response.ok) {
    throw new CacheClientError(response.error || 'Failed to remove user from cache.');
  }
}
