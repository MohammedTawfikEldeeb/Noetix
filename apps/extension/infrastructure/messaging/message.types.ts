import type { CachedVideoSnapshot } from '../../features/video-cache/types/cache.types';

export type CacheReadRequest = {
  type: 'NOETIX_CACHE_READ';
  payload: {
    userId: string;
    videoId: string;
  };
};

export type CacheWriteRequest = {
  type: 'NOETIX_CACHE_WRITE';
  payload: {
    userId: string;
    snapshot: CachedVideoSnapshot;
  };
};

export type CacheRemoveUserRequest = {
  type: 'NOETIX_CACHE_REMOVE_USER';
  payload: {
    userId: string;
  };
};

export type CacheGetHighlightsRequest = {
  type: 'NOETIX_GET_PAGE_HIGHLIGHTS';
  url: string;
};

export type CacheMessageRequest =
  | CacheReadRequest
  | CacheWriteRequest
  | CacheRemoveUserRequest;

export type CacheResponse<T = unknown> = {
  ok: boolean;
  data?: T;
  error?: string;
};
