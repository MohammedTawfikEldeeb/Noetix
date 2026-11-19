import { transcriptFingerprint } from '../../transcripts/utils/transcript.utils';
import { summaryArtifactKey } from '../../summaries/cache/summary-cache';
import type { ContentSource } from '../types/content.types';
import type {
  ArtifactPatch,
  CachedSummary,
  ContentArtifacts,
  ContentUserData,
  UserDataPatch,
} from './content-cache.types';

/** Recent chat messages kept locally per conversation; full history stays on the backend. */
export const MAX_RECENT_MESSAGES = 50;

export function emptyArtifacts(source: ContentSource): ContentArtifacts {
  return {
    schema: 3,
    source,
    metadata: { contentId: null, title: '' },
    transcript: null,
    summaries: {},
    webpage: null,
    selectionSummaries: {},
    suggestions: {},
  };
}

export function emptyUserData(source: ContentSource, now: number): ContentUserData {
  return { schema: 3, source, contentId: null, notes: [], highlights: [], conversations: [], recentMessages: {}, syncedAt: now };
}

/** Drops summaries generated from a different version of the source content. */
function keepSummariesFor(summaries: Record<string, CachedSummary>, sourceVersion: string | null): Record<string, CachedSummary> {
  return Object.fromEntries(Object.entries(summaries).filter(([, summary]) =>
    summary.sourceVersion === null || summary.sourceVersion === sourceVersion));
}

function applyArtifactPatch(current: ContentArtifacts, patch: ArtifactPatch): ContentArtifacts {
  switch (patch.op) {
    case 'setMetadata': {
      const metadata = { ...current.metadata };
      for (const [key, value] of Object.entries(patch.metadata)) {
        // Keep known values when a partial update omits or blanks them.
        if (value !== undefined && value !== '') (metadata as Record<string, unknown>)[key] = value;
      }
      return { ...current, metadata };
    }
    case 'setTranscript': {
      const previous = transcriptFingerprint(current.transcript?.segments ?? []);
      const next = transcriptFingerprint(patch.transcript.segments);
      return {
        ...current,
        transcript: patch.transcript,
        summaries: previous === next ? current.summaries : keepSummariesFor(current.summaries, next),
      };
    }
    case 'putSummary':
      return { ...current, summaries: { ...current.summaries, [summaryArtifactKey(patch.summary)]: patch.summary } };
    case 'setWebpage': {
      const changed = current.webpage !== null && current.webpage.contentHash !== patch.webpage.contentHash;
      return {
        ...current,
        webpage: patch.webpage,
        summaries: changed ? keepSummariesFor(current.summaries, patch.webpage.contentHash) : current.summaries,
      };
    }
    case 'setSelectionSummaries':
      return { ...current, selectionSummaries: { ...current.selectionSummaries, [patch.language]: patch.items } };
    case 'setSuggestions':
      return { ...current, suggestions: { ...current.suggestions, [patch.language]: patch.items } };
  }
}

/** Applies patches in order, starting from an empty entry when none exists. */
export function applyArtifactPatches(
  current: ContentArtifacts | null,
  source: ContentSource,
  patches: readonly ArtifactPatch[],
): ContentArtifacts {
  return patches.reduce(applyArtifactPatch, current ?? emptyArtifacts(source));
}

function applyUserDataPatch(current: ContentUserData, patch: UserDataPatch): ContentUserData {
  switch (patch.op) {
    case 'replace': {
      const conversations = patch.conversations ?? current.conversations;
      const liveIds = new Set(conversations.map((conversation) => conversation.id));
      return {
        ...current,
        contentId: patch.contentId !== undefined ? patch.contentId : current.contentId,
        notes: patch.notes ?? current.notes,
        highlights: patch.highlights ?? current.highlights,
        conversations,
        recentMessages: Object.fromEntries(Object.entries(current.recentMessages).filter(([id]) => liveIds.has(id))),
      };
    }
    case 'upsertNote': {
      const exists = current.notes.some((note) => note.id === patch.note.id);
      return {
        ...current,
        notes: exists ? current.notes.map((note) => note.id === patch.note.id ? { ...note, ...patch.note } : note) : [...current.notes, patch.note],
      };
    }
    case 'removeNote':
      return { ...current, notes: current.notes.filter((note) => note.id !== patch.noteId) };
    case 'removeHighlight':
      return { ...current, highlights: current.highlights.filter((highlight) => highlight.id !== patch.highlightId) };
    case 'setMessages':
      return {
        ...current,
        recentMessages: { ...current.recentMessages, [patch.conversationId]: patch.messages.slice(-MAX_RECENT_MESSAGES) },
      };
    case 'appendMessages': {
      const prior = current.recentMessages[patch.conversationId] ?? [];
      const existing = current.conversations.find((conversation) => conversation.id === patch.conversationId);
      const conversation = existing ?? { id: patch.conversationId, title: patch.title ?? null };
      return {
        ...current,
        conversations: [conversation, ...current.conversations.filter((item) => item.id !== patch.conversationId)],
        recentMessages: {
          ...current.recentMessages,
          [patch.conversationId]: [...prior, ...patch.messages].slice(-MAX_RECENT_MESSAGES),
        },
      };
    }
  }
}

export function applyUserDataPatches(
  current: ContentUserData | null,
  source: ContentSource,
  patches: readonly UserDataPatch[],
  now: number,
): ContentUserData {
  const next = patches.reduce(applyUserDataPatch, current ?? emptyUserData(source, now));
  return { ...next, syncedAt: now };
}

/**
 * Patches that carry a guest entry's artifacts into an account entry without
 * overwriting anything the account already has. Guest summaries are kept only
 * if they match the transcript the account entry will end up with.
 */
export function missingArtifactPatches(guest: ContentArtifacts, current: ContentArtifacts | null): ArtifactPatch[] {
  const patches: ArtifactPatch[] = [];
  if (guest.metadata.title && !current?.metadata.title) {
    patches.push({ op: 'setMetadata', metadata: { title: guest.metadata.title, sourceUrl: guest.metadata.sourceUrl, author: guest.metadata.author } });
  }
  if (guest.transcript && !current?.transcript) patches.push({ op: 'setTranscript', transcript: guest.transcript });
  const finalFingerprint = transcriptFingerprint((current?.transcript ?? guest.transcript)?.segments ?? []);
  for (const [key, summary] of Object.entries(guest.summaries)) {
    const usable = summary.sourceVersion === null || summary.sourceVersion === finalFingerprint;
    if (usable && !current?.summaries[key]) patches.push({ op: 'putSummary', summary });
  }
  for (const [language, items] of Object.entries(guest.suggestions)) {
    if (!current?.suggestions[language]) patches.push({ op: 'setSuggestions', language, items });
  }
  return patches;
}
