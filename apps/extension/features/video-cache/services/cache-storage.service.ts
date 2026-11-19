import { chromeStorage } from '../../../infrastructure/storage/chrome-storage';
import { CACHE_INDEX_KEY } from '../constants/cache.constants';
import type { CachedVideoSnapshot, VideoCacheIndex } from '../types/cache.types';
import { videoStorageKey } from '../utils/cache-key';

export class CacheStorageService {
  async getIndex(): Promise<VideoCacheIndex | null> {
    const data = await chromeStorage.get<Record<string, unknown>>(CACHE_INDEX_KEY);
    const index = data[CACHE_INDEX_KEY] as VideoCacheIndex | undefined;
    if (index && index.version === 2 && index.items && typeof index.items === 'object') {
      return index;
    }
    return null;
  }

  async saveIndex(index: VideoCacheIndex): Promise<void> {
    await chromeStorage.set({ [CACHE_INDEX_KEY]: index });
  }

  async getVideo(userId: string, videoId: string): Promise<CachedVideoSnapshot | null> {
    const key = videoStorageKey(userId, videoId);
    const data = await chromeStorage.get<Record<string, unknown>>(key);
    const snapshot = data[key] as CachedVideoSnapshot | undefined;
    if (snapshot && snapshot.videoId === videoId) {
      return snapshot;
    }
    return null;
  }

  async saveVideo(userId: string, snapshot: CachedVideoSnapshot): Promise<void> {
    const key = videoStorageKey(userId, snapshot.videoId);
    await chromeStorage.set({ [key]: snapshot });
  }

  async removeVideos(storageKeys: string[]): Promise<void> {
    if (storageKeys.length === 0) return;
    await chromeStorage.remove(storageKeys);
  }

  async removeUserData(userId: string, userVideoStorageKeys: string[]): Promise<void> {
    const encodedUserId = encodeURIComponent(userId);
    const allStored = await chromeStorage.get<Record<string, unknown>>(null);
    const removeKeys: string[] = [...userVideoStorageKeys];

    for (const key of Object.keys(allStored)) {
      if (
        key.startsWith(`noetixChatQuestionSuggestions.v6.${encodedUserId}.`) ||
        key.startsWith(`noetixAskedChatQuestions.v2.${encodedUserId}.`)
      ) {
        removeKeys.push(key);
      }
    }

    if (removeKeys.length > 0) {
      await chromeStorage.remove(removeKeys);
    }
  }
}
