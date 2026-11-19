import type { Segment, PageHighlight } from '../../../shared/types/common.types';

export type CachedWebpageData = {
  url: string;
  pageId: string;
  text: string;
  summary: string;
  summaryLanguage?: string;
  summaryType?: string;
  selectionSummaries: { id: string; text: string; selected_text: string }[];
  selectionSummariesByLanguage?: Record<string, { id: string; text: string; selected_text: string }[]>;
};

export type CachedVideoSnapshot = {
  videoId: string;
  contentId: string | null;
  title: string;
  transcript: Segment[];
  transcriptLanguage?: string | null;
  webpage?: CachedWebpageData;
  summaries: Record<string, { text: string; savedAt: number }>;
  notes: {
    id: string;
    body: string;
    start_seconds: number | null;
    source_text?: string | null;
    instruction?: string | null;
    created_at?: string;
  }[];
  highlights: PageHighlight[];
  conversations: { id: string; title?: string }[];
  chatHistories: Record<string, { role: 'user' | 'assistant'; body: string }[]>;
  suggestions: Record<string, { question: string; context: string; icon: 'idea' | 'evidence' | 'connection' }[]>;
  updatedAt: number;
  lastAccessedAt: number;
};

export type CachedVideoReadResult = {
  snapshot: CachedVideoSnapshot;
  stale: boolean;
};

export type VideoCacheIndexItem = {
  key: string;              // composite unique key: `${userId}:${videoId}`
  userId: string;
  videoId: string;
  storageKey: string;       // e.g. "noetix.videoCache.v2.video.<encodedUserId>.<videoId>"
  updatedAt: number;
  lastAccessedAt: number;
  byteSize: number;
  webpageUrl?: string;      // cached URL if webpage
  webpagePageId?: string;   // cached pageId if webpage
};

export type VideoCacheIndex = {
  version: 2;
  items: Record<string, VideoCacheIndexItem>;
  totalBytes: number;
  updatedAt: number;
};

export interface CacheConfig {
  ttlMs: number;
  maxVideos: number;
  maxBytes: number;
  accessThrottleMs: number;
}
