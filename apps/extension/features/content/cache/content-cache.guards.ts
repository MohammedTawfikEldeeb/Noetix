import { isArrayOf, isNonEmptyString, isOptionalNumber, isOptionalString, isRecord, isString } from '../../../shared/utils/guards';
import type { ChatMessageItem, ChatQuestionSuggestion, ConversationSummary } from '../../chat/types/chat.types';
import type { Highlight } from '../../highlights/types/highlight.types';
import { isHighlightColor } from '../../highlights/utils/highlight.utils';
import type { Note } from '../../notes/types/note.types';
import type { Segment } from '../../transcripts/types/transcript.types';
import type { ArtifactPatch, CachedSelectionSummary, CachedSummary, UserDataPatch } from './content-cache.types';

/** Structural validation of cache patches arriving over runtime messaging. */

const isSegment = (value: unknown): value is Segment =>
  isRecord(value) && isString(value.text) && typeof value.start_seconds === 'number' && isOptionalNumber(value.duration_seconds);

const isSummary = (value: unknown): value is CachedSummary =>
  isRecord(value) && value.scope === 'page' && isNonEmptyString(value.summaryType) && isString(value.language)
  && isOptionalString(value.sourceVersion) && typeof value.generationVersion === 'number'
  && isString(value.text) && typeof value.savedAt === 'number';

const isSelectionSummary = (value: unknown): value is CachedSelectionSummary =>
  isRecord(value) && isString(value.id) && isString(value.text) && isString(value.selected_text);

const isSuggestion = (value: unknown): value is ChatQuestionSuggestion =>
  isRecord(value) && isString(value.question) && isString(value.context)
  && (value.icon === 'idea' || value.icon === 'evidence' || value.icon === 'connection');

export const isNote = (value: unknown): value is Note =>
  isRecord(value) && isNonEmptyString(value.id) && isString(value.body)
  && isOptionalNumber(value.start_seconds) && isOptionalString(value.source_text)
  && isOptionalString(value.instruction) && isOptionalString(value.created_at);

export const isHighlight = (value: unknown): value is Highlight =>
  isRecord(value) && isNonEmptyString(value.id) && isString(value.selected_text) && isHighlightColor(value.color)
  && (value.anchor_data === null || (isRecord(value.anchor_data) && isString(value.anchor_data.exact)));

const isConversation = (value: unknown): value is ConversationSummary =>
  isRecord(value) && isNonEmptyString(value.id) && isOptionalString(value.title);

export const isChatMessage = (value: unknown): value is ChatMessageItem =>
  isRecord(value) && (value.role === 'user' || value.role === 'assistant') && isString(value.body);

export function isArtifactPatch(value: unknown): value is ArtifactPatch {
  if (!isRecord(value)) return false;
  switch (value.op) {
    case 'setMetadata':
      return isRecord(value.metadata) && isOptionalString(value.metadata.contentId) && isOptionalString(value.metadata.title)
        && isOptionalString(value.metadata.sourceUrl) && isOptionalString(value.metadata.author);
    case 'setTranscript':
      return isRecord(value.transcript) && isOptionalString(value.transcript.language) && isArrayOf(value.transcript.segments, isSegment);
    case 'putSummary':
      return isSummary(value.summary);
    case 'setWebpage':
      return isRecord(value.webpage) && isString(value.webpage.url) && isNonEmptyString(value.webpage.pageId)
        && isString(value.webpage.text) && isNonEmptyString(value.webpage.contentHash);
    case 'setSelectionSummaries':
      return isString(value.language) && isArrayOf(value.items, isSelectionSummary);
    case 'setSuggestions':
      return isString(value.language) && isArrayOf(value.items, isSuggestion);
    default:
      return false;
  }
}

export function isUserDataPatch(value: unknown): value is UserDataPatch {
  if (!isRecord(value)) return false;
  switch (value.op) {
    case 'replace':
      return isOptionalString(value.contentId)
        && (value.notes === undefined || isArrayOf(value.notes, isNote))
        && (value.highlights === undefined || isArrayOf(value.highlights, isHighlight))
        && (value.conversations === undefined || isArrayOf(value.conversations, isConversation));
    case 'upsertNote':
      return isNote(value.note);
    case 'removeNote':
      return isNonEmptyString(value.noteId);
    case 'upsertHighlight':
      return isHighlight(value.highlight);
    case 'removeHighlight':
      return isNonEmptyString(value.highlightId);
    case 'setMessages':
      return isNonEmptyString(value.conversationId) && isArrayOf(value.messages, isChatMessage);
    case 'appendMessages':
      return isNonEmptyString(value.conversationId) && isArrayOf(value.messages, isChatMessage) && isOptionalString(value.title);
    default:
      return false;
  }
}
