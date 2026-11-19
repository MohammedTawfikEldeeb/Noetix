import { chromeStorage } from '../../../infrastructure/storage/chrome-storage';
import type { ChatQuestionSuggestion } from '../types/chat.types';

/**
 * Small per-device UI state for suggested questions, outside the content cache:
 * - which suggested questions the user already asked (signed in or guest);
 * - suggestions for guests, who have no user-scoped cache entry.
 * Both are removed with the user's cache on sign-out.
 */

const askedKey = (accountId: string, videoId: string) => `noetixAskedChatQuestions.v2.${encodeURIComponent(accountId)}.${videoId}`;
const guestSuggestionsKey = (videoId: string, language: string) => `noetixChatQuestionSuggestions.v6.${encodeURIComponent('guest')}.${videoId}.${language}`;

export async function readAskedQuestions(accountId: string, videoId: string): Promise<string[]> {
  const key = askedKey(accountId, videoId);
  const stored = (await chromeStorage.get<Record<string, unknown>>(key))[key];
  return Array.isArray(stored) ? stored.filter((question): question is string => typeof question === 'string') : [];
}

export async function rememberAskedQuestion(accountId: string, videoId: string, normalizedQuestion: string): Promise<void> {
  const prior = await readAskedQuestions(accountId, videoId);
  await chromeStorage.set({ [askedKey(accountId, videoId)]: [...new Set([...prior, normalizedQuestion])] });
}

export async function readGuestSuggestions(videoId: string, language: string): Promise<unknown> {
  const key = guestSuggestionsKey(videoId, language);
  return (await chromeStorage.get<Record<string, unknown>>(key))[key];
}

export async function writeGuestSuggestions(videoId: string, language: string, suggestions: ChatQuestionSuggestion[]): Promise<void> {
  await chromeStorage.set({ [guestSuggestionsKey(videoId, language)]: suggestions });
}
