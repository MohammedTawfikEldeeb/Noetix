import type { KeyValueStorage } from '../../../infrastructure/storage/chrome-storage';
import type { CacheStore } from '../../../infrastructure/storage/cache/cache-store';
import { isArrayOf, isRecord, isString } from '../../../shared/utils/guards';
import { sha256 } from '../../../shared/utils/text';
import type { ChatMessageItem, ChatQuestionSuggestion, ConversationSummary } from '../../chat/types/chat.types';
import { toHighlight } from '../../highlights/utils/highlight.utils';
import { SUMMARY_GENERATION_VERSION, summaryArtifactKey } from '../../summaries/cache/summary-cache';
import type { Segment } from '../../transcripts/types/transcript.types';
import { transcriptFingerprint } from '../../transcripts/utils/transcript.utils';
import { resourceKeyFor, type ContentSource } from '../types/content.types';
import {
  CONTENT_CACHE_MIGRATION_LOCK_KEY,
  LEGACY_V1_KEY,
  LEGACY_V2_INDEX_KEY,
  LEGACY_V2_PREFIX,
} from './content-cache.constants';
import { isChatMessage, isNote } from './content-cache.guards';
import { MAX_RECENT_MESSAGES } from './content-cache.patches';
import type { CachedSelectionSummary, CachedSummary, ContentArtifacts, ContentUserData } from './content-cache.types';

/** A lock older than this is assumed to belong to a worker that was stopped mid-migration. */
const LOCK_STALE_MS = 2 * 60 * 1000;

/** Shape written by the v1 (monolithic) and v2 (per-video) video caches. */
type LegacySnapshot = {
  videoId?: unknown;
  contentId?: unknown;
  title?: unknown;
  transcript?: unknown;
  transcriptLanguage?: unknown;
  webpage?: unknown;
  summaries?: unknown;
  notes?: unknown;
  highlights?: unknown;
  conversations?: unknown;
  chatHistories?: unknown;
  suggestions?: unknown;
  updatedAt?: unknown;
  lastAccessedAt?: unknown;
};

type LegacyItem = { userId: string; snapshot: LegacySnapshot; sourceKeys: string[] };

type ConvertedItem = {
  userId: string;
  source: ContentSource;
  artifacts: ContentArtifacts;
  userData: ContentUserData;
  updatedAt: number;
  lastAccessedAt: number;
};

export type MigrationReport =
  | { status: 'none' }
  | { status: 'locked' }
  | { status: 'migrated'; migrated: number; skipped: number; removedKeys: number }
  | { status: 'failed'; error: string };

const isSegment = (value: unknown): value is Segment =>
  isRecord(value) && isString(value.text) && typeof value.start_seconds === 'number';

const isSuggestion = (value: unknown): value is ChatQuestionSuggestion =>
  isRecord(value) && isString(value.question) && isString(value.context)
  && (value.icon === 'idea' || value.icon === 'evidence' || value.icon === 'connection');

const isSelectionSummary = (value: unknown): value is CachedSelectionSummary =>
  isRecord(value) && isString(value.id) && isString(value.text) && isString(value.selected_text);

function parseLegacyCompositeKey(key: string): string | null {
  const colon = key.indexOf(':');
  if (colon <= 0) return null;
  try {
    return decodeURIComponent(key.slice(0, colon));
  } catch {
    return key.slice(0, colon);
  }
}

function legacySummaries(raw: unknown, sourceVersion: string | null, savedFallback: number): Record<string, CachedSummary> {
  const summaries: Record<string, CachedSummary> = {};
  if (!isRecord(raw)) return summaries;
  // Legacy keys were `${summaryType}:${language}`.
  for (const [key, value] of Object.entries(raw)) {
    if (!isRecord(value) || !isString(value.text) || !value.text) continue;
    const [summaryType, language] = key.split(':');
    if (!summaryType) continue;
    const summary: CachedSummary = {
      scope: 'page',
      summaryType,
      language: language || 'auto',
      sourceVersion,
      generationVersion: SUMMARY_GENERATION_VERSION,
      text: value.text,
      savedAt: typeof value.savedAt === 'number' ? value.savedAt : savedFallback,
    };
    summaries[summaryArtifactKey(summary)] = summary;
  }
  return summaries;
}

/** Converts one legacy snapshot into v3 artifacts + user-data mirror; `null` if unusable. */
export async function convertLegacySnapshot(userId: string, snapshot: LegacySnapshot, now: number): Promise<ConvertedItem | null> {
  if (!isString(snapshot.videoId) || !snapshot.videoId) return null;
  const updatedAt = typeof snapshot.updatedAt === 'number' ? snapshot.updatedAt : now;
  const lastAccessedAt = typeof snapshot.lastAccessedAt === 'number' ? snapshot.lastAccessedAt : updatedAt;
  const legacyWebpage = isRecord(snapshot.webpage) ? snapshot.webpage : null;
  const source: ContentSource = legacyWebpage
    ? { sourceType: 'webpage', sourceId: isString(legacyWebpage.pageId) && legacyWebpage.pageId ? legacyWebpage.pageId : snapshot.videoId }
    : { sourceType: 'youtube', sourceId: snapshot.videoId };

  const segments = Array.isArray(snapshot.transcript) ? snapshot.transcript.filter(isSegment) : [];
  const webpageText = legacyWebpage && isString(legacyWebpage.text) ? legacyWebpage.text : '';
  const contentHash = webpageText ? await sha256(webpageText) : null;
  const sourceVersion = source.sourceType === 'webpage' ? contentHash : transcriptFingerprint(segments);
  const summaries = legacySummaries(snapshot.summaries, sourceVersion, updatedAt);

  const selectionSummaries: Record<string, CachedSelectionSummary[]> = {};
  if (legacyWebpage) {
    // The old single `summary` field predates per-language summary keys.
    if (isString(legacyWebpage.summary) && legacyWebpage.summary) {
      const legacy: CachedSummary = {
        scope: 'page',
        summaryType: isString(legacyWebpage.summaryType) ? legacyWebpage.summaryType : 'detailed',
        language: isString(legacyWebpage.summaryLanguage) ? legacyWebpage.summaryLanguage : 'auto',
        sourceVersion,
        generationVersion: SUMMARY_GENERATION_VERSION,
        text: legacyWebpage.summary,
        savedAt: updatedAt,
      };
      summaries[summaryArtifactKey(legacy)] ??= legacy;
    }
    if (isRecord(legacyWebpage.selectionSummariesByLanguage)) {
      for (const [language, items] of Object.entries(legacyWebpage.selectionSummariesByLanguage)) {
        if (isArrayOf(items, isSelectionSummary)) selectionSummaries[language] = items;
      }
    }
  }

  const suggestions: Record<string, ChatQuestionSuggestion[]> = {};
  if (isRecord(snapshot.suggestions)) {
    for (const [language, items] of Object.entries(snapshot.suggestions)) {
      if (isArrayOf(items, isSuggestion)) suggestions[language] = items;
    }
  }

  const conversations: ConversationSummary[] = Array.isArray(snapshot.conversations)
    ? snapshot.conversations.filter((row): row is ConversationSummary => isRecord(row) && isString(row.id) && row.id.length > 0)
      .map((row) => ({ id: row.id, title: isString(row.title) ? row.title : null }))
    : [];
  const recentMessages: Record<string, ChatMessageItem[]> = {};
  if (isRecord(snapshot.chatHistories)) {
    for (const [conversationId, messages] of Object.entries(snapshot.chatHistories)) {
      if (Array.isArray(messages)) recentMessages[conversationId] = messages.filter(isChatMessage).slice(-MAX_RECENT_MESSAGES);
    }
  }

  const contentId = isString(snapshot.contentId) && snapshot.contentId ? snapshot.contentId : null;
  return {
    userId,
    source,
    updatedAt,
    lastAccessedAt,
    artifacts: {
      schema: 3,
      source,
      metadata: { contentId, title: isString(snapshot.title) ? snapshot.title : '' },
      transcript: segments.length ? { language: isString(snapshot.transcriptLanguage) ? snapshot.transcriptLanguage : null, segments } : null,
      summaries,
      webpage: legacyWebpage && contentHash
        ? { url: isString(legacyWebpage.url) ? legacyWebpage.url : '', pageId: source.sourceId, text: webpageText, contentHash }
        : null,
      selectionSummaries,
      suggestions,
    },
    userData: {
      schema: 3,
      source,
      contentId,
      notes: Array.isArray(snapshot.notes)
        ? snapshot.notes.map((note) => isRecord(note) ? { ...note, start_seconds: note.start_seconds ?? null } : note).filter(isNote)
        : [],
      highlights: Array.isArray(snapshot.highlights)
        ? snapshot.highlights
          .filter((row): row is { id: string; selected_text: string } => isRecord(row) && isString(row.id) && isString(row.selected_text))
          .map(toHighlight)
        : [],
      conversations,
      recentMessages,
      syncedAt: updatedAt,
    },
  };
}

/**
 * One-time, idempotent migration of the legacy video caches (v1 monolithic
 * key, v2 per-video keys) into the v3 content cache.
 *
 * Safety rules:
 * - Legacy data is removed only after every converted entry is written and
 *   read back successfully.
 * - Any failure leaves legacy data untouched; the next run retries.
 * - Existing v3 entries that are newer than their legacy copy are kept.
 * - A storage lock prevents two runs from interleaving.
 */
export class ContentCacheMigration {
  constructor(
    private readonly storage: KeyValueStorage,
    private readonly store: CacheStore,
    private readonly now: () => number = Date.now,
  ) {}

  async run(): Promise<MigrationReport> {
    const stored = await this.storage.get<Record<string, unknown>>([LEGACY_V1_KEY, LEGACY_V2_INDEX_KEY, CONTENT_CACHE_MIGRATION_LOCK_KEY]);
    const hasV1 = LEGACY_V1_KEY in stored;
    const hasV2 = LEGACY_V2_INDEX_KEY in stored;
    if (!hasV1 && !hasV2) return { status: 'none' };

    const lock = stored[CONTENT_CACHE_MIGRATION_LOCK_KEY];
    if (isRecord(lock) && typeof lock.startedAt === 'number' && this.now() - lock.startedAt < LOCK_STALE_MS) {
      return { status: 'locked' };
    }
    try {
      await this.storage.set({ [CONTENT_CACHE_MIGRATION_LOCK_KEY]: { startedAt: this.now() } });
      const items = await this.collectLegacyItems(stored[LEGACY_V1_KEY], stored[LEGACY_V2_INDEX_KEY]);
      // Newest copy wins: existing v3 entries, then whichever legacy copy is newer.
      const newest = new Map((await this.store.entries()).map((entry) => [`${entry.kind}|${entry.userId}|${entry.resourceKey}`, entry.updatedAt]));
      const written: Array<{ kind: 'artifacts' | 'userData'; userId: string; resourceKey: string; source: ContentSource }> = [];
      let migrated = 0;
      let skipped = 0;

      for (const item of items) {
        const converted = await convertLegacySnapshot(item.userId, item.snapshot, this.now());
        if (!converted) { skipped += 1; continue; }
        const resourceKey = resourceKeyFor(converted.source);
        for (const kind of ['artifacts', 'userData'] as const) {
          const identity = `${kind}|${converted.userId}|${resourceKey}`;
          const current = newest.get(identity);
          if (current !== undefined && current >= converted.updatedAt) continue;
          const result = await this.store.put(kind, converted.userId, resourceKey, converted[kind], {
            updatedAt: converted.updatedAt,
            lastAccessedAt: converted.lastAccessedAt,
          });
          newest.set(identity, converted.updatedAt);
          if (result.stored) written.push({ kind, userId: converted.userId, resourceKey, source: converted.source });
        }
        migrated += 1;
      }

      await this.verify(written);
      const removedKeys = await this.removeLegacy(stored[LEGACY_V2_INDEX_KEY]);
      return { status: 'migrated', migrated, skipped, removedKeys };
    } catch (error) {
      console.error('[Noetix] Content cache migration failed; legacy data was kept.', error);
      return { status: 'failed', error: error instanceof Error ? error.message : String(error) };
    } finally {
      await this.storage.remove(CONTENT_CACHE_MIGRATION_LOCK_KEY).catch(() => undefined);
    }
  }

  private async collectLegacyItems(v1: unknown, v2Index: unknown): Promise<LegacyItem[]> {
    const items: LegacyItem[] = [];
    if (isRecord(v2Index) && isRecord(v2Index.items)) {
      const refs = Object.values(v2Index.items).filter((item): item is { userId: string; storageKey: string } =>
        isRecord(item) && isString(item.userId) && isString(item.storageKey));
      const snapshots = refs.length ? await this.storage.get<Record<string, unknown>>(refs.map((ref) => ref.storageKey)) : {};
      for (const ref of refs) {
        const snapshot = snapshots[ref.storageKey];
        if (isRecord(snapshot)) items.push({ userId: ref.userId, snapshot, sourceKeys: [ref.storageKey] });
      }
    }
    if (isRecord(v1)) {
      for (const [key, snapshot] of Object.entries(v1)) {
        if (!isRecord(snapshot)) continue;
        // v2 already absorbed some v1 data in earlier releases; v2 copies win below.
        items.push({ userId: parseLegacyCompositeKey(key) ?? 'legacy-user', snapshot, sourceKeys: [LEGACY_V1_KEY] });
      }
    }
    return items;
  }

  /** Reads every written entry back; throws if any is missing or malformed. */
  private async verify(written: Array<{ kind: 'artifacts' | 'userData'; userId: string; resourceKey: string; source: ContentSource }>): Promise<void> {
    if (!written.length) return;
    const index = await this.store.readIndex();
    for (const item of written) {
      const entry = index.entries[this.store.entryKey(item.kind, item.userId, item.resourceKey)];
      if (!entry) continue; // Legitimately evicted by TTL/budget while migrating.
      const value = await this.store.peek<{ schema?: unknown; source?: ContentSource }>(entry);
      if (!value || value.schema !== 3 || value.source?.sourceId !== item.source.sourceId) {
        throw new Error(`Migration verification failed for ${item.resourceKey}.`);
      }
    }
  }

  private async removeLegacy(v2Index: unknown): Promise<number> {
    const keys = new Set<string>([LEGACY_V1_KEY, LEGACY_V2_INDEX_KEY]);
    if (isRecord(v2Index) && isRecord(v2Index.items)) {
      for (const item of Object.values(v2Index.items)) {
        if (isRecord(item) && isString(item.storageKey)) keys.add(item.storageKey);
      }
    }
    // v2 could leave unindexed snapshots behind; remove those too.
    const all = await this.storage.get<Record<string, unknown>>(null);
    for (const key of Object.keys(all)) if (key.startsWith(LEGACY_V2_PREFIX)) keys.add(key);
    await this.storage.remove([...keys]);
    return keys.size;
  }
}
