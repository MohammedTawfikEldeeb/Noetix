import type { ContentUserData } from './content-cache.types';

/** Most recent conversation for a content item and its locally kept recent messages. */
export function latestConversation(userData: ContentUserData | null | undefined) {
  const conversation = userData?.conversations[0];
  return conversation
    ? { id: conversation.id, messages: userData?.recentMessages[conversation.id] ?? [] }
    : null;
}
