import type { ChatMessageItem, ChatQuestionSuggestion, ConversationSummary } from '../../chat/types/chat.types';
import type { Highlight } from '../../highlights/types/highlight.types';
import type { Note } from '../../notes/types/note.types';
import type { Transcript } from '../../transcripts/types/transcript.types';
import type { ContentMetadata, ContentSource } from '../types/content.types';

/**
 * A generated summary artifact. It is only reusable when every input that
 * produced it still matches — see `selectCachedSummary`.
 */
export type CachedSummary = {
  scope: 'page';
  summaryType: string;
  /** Output language (`auto` when unset). */
  language: string;
  /** Transcript fingerprint (video) or extracted-text hash (webpage). */
  sourceVersion: string | null;
  /** Bumped when prompts change so older generations stop matching. */
  generationVersion: number;
  text: string;
  savedAt: number;
};

/** A selection summary. The backend saves these on generation (scope `selection`). */
export type CachedSelectionSummary = { id: string; text: string; selected_text: string };

/** Extracted, readable webpage text (never raw HTML). */
export type CachedWebpageContent = {
  url: string;
  pageId: string;
  text: string;
  /** SHA-256 of `text`, used to detect page changes. */
  contentHash: string;
};

/**
 * Disposable, regenerable data for one content item. Subject to TTL and the
 * global LRU budget.
 */
export type ContentArtifacts = {
  schema: 3;
  source: ContentSource;
  metadata: ContentMetadata;
  transcript: Transcript | null;
  /** Keyed by `summaryArtifactKey`. */
  summaries: Record<string, CachedSummary>;
  webpage: CachedWebpageContent | null;
  /** Keyed by output language. */
  selectionSummaries: Record<string, CachedSelectionSummary[]>;
  /** Suggested chat questions, keyed by output language. */
  suggestions: Record<string, ChatQuestionSuggestion[]>;
};

/**
 * Read-only mirror of backend-owned records for one content item, used for
 * instant first paint. It is replaced from backend responses and patched only
 * after a backend write succeeds; it is never the source of truth.
 */
export type ContentUserData = {
  schema: 3;
  source: ContentSource;
  contentId: string | null;
  notes: Note[];
  highlights: Highlight[];
  conversations: ConversationSummary[];
  /** Last `MAX_RECENT_MESSAGES` messages per conversation. */
  recentMessages: Record<string, ChatMessageItem[]>;
  syncedAt: number;
};

export type ArtifactPatch =
  | { op: 'setMetadata'; metadata: Partial<ContentMetadata> }
  | { op: 'setTranscript'; transcript: Transcript }
  | { op: 'putSummary'; summary: CachedSummary }
  | { op: 'setWebpage'; webpage: CachedWebpageContent }
  | { op: 'setSelectionSummaries'; language: string; items: CachedSelectionSummary[] }
  | { op: 'setSuggestions'; language: string; items: ChatQuestionSuggestion[] };

export type UserDataPatch =
  | { op: 'replace'; contentId?: string | null; notes?: Note[]; highlights?: Highlight[]; conversations?: ConversationSummary[] }
  | { op: 'upsertNote'; note: Note }
  | { op: 'removeNote'; noteId: string }
  | { op: 'upsertHighlight'; highlight: Highlight }
  | { op: 'removeHighlight'; highlightId: string }
  | { op: 'setMessages'; conversationId: string; messages: ChatMessageItem[] }
  | { op: 'appendMessages'; conversationId: string; messages: ChatMessageItem[]; title?: string | null };

export type ContentCacheRead = {
  artifacts: { value: ContentArtifacts; stale: boolean } | null;
  userData: { value: ContentUserData; stale: boolean } | null;
};
