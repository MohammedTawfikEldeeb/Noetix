import { chromeStorage } from '../../../infrastructure/storage/chrome-storage';

/**
 * Which suggested questions the user already asked, per account (or `guest`).
 * Moved into the account at sign-in and removed with the user's cache on sign-out.
 */

const askedKey = (accountId: string, videoId: string) => `noetixAskedChatQuestions.v2.${encodeURIComponent(accountId)}.${videoId}`;

export async function readAskedQuestions(accountId: string, videoId: string): Promise<string[]> {
  const key = askedKey(accountId, videoId);
  const stored = (await chromeStorage.get<Record<string, unknown>>(key))[key];
  return Array.isArray(stored) ? stored.filter((question): question is string => typeof question === 'string') : [];
}

export async function rememberAskedQuestion(accountId: string, videoId: string, normalizedQuestion: string): Promise<void> {
  const prior = await readAskedQuestions(accountId, videoId);
  await chromeStorage.set({ [askedKey(accountId, videoId)]: [...new Set([...prior, normalizedQuestion])] });
}
