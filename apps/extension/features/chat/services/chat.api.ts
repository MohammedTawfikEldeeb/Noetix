import { withSelectedModel } from '../../models/services/model-request';
import { readJson } from '../../../infrastructure/api/api-errors';
import { readTextStream } from '../../../infrastructure/api/sse';
import { authenticatedFetch } from '../../auth/services/auth.service';
import type { ChatMessageItem, ConversationSummary } from '../types/chat.types';

/**
 * Backend chat endpoints. Conversation metadata, message history and message
 * submission are separate calls so history is fetched only when needed.
 *
 * Gap: the backend has no message pagination — GET returns the whole
 * conversation. The client keeps only recent messages locally.
 */

/** GET /chat/conversations?content_id= — metadata only, newest first (max 50). */
export async function listConversations(apiBase: string, contentId: string): Promise<ConversationSummary[]> {
  const response = await authenticatedFetch(apiBase, `/chat/conversations?content_id=${encodeURIComponent(contentId)}`);
  return (await readJson<{ items: ConversationSummary[] }>(response, 'Could not load conversations')).items;
}

/** GET /chat/conversations/{conversation_id} — full message history. */
export async function getConversationMessages(apiBase: string, conversationId: string): Promise<ChatMessageItem[]> {
  const response = await authenticatedFetch(apiBase, `/chat/conversations/${encodeURIComponent(conversationId)}`);
  const data = await readJson<{ messages?: Array<{ role: 'user' | 'assistant'; body: string }> }>(response, 'Could not load this conversation');
  return (data.messages ?? []).map(({ role, body }) => ({ role, body }));
}

/**
 * POST /chat/{content_id}/messages — streams the assistant reply. Resolves
 * with the full answer and the conversation id (new on the first message).
 */
export async function sendChatMessage(
  apiBase: string,
  input: { contentId: string; conversationId: string | null; body: string; userId?: string | null },
  onDelta: (text: string) => void,
): Promise<{ answer: string; conversationId: string | null }> {
  const response = await authenticatedFetch(apiBase, `/chat/${encodeURIComponent(input.contentId)}/messages`, await withSelectedModel({
    method: 'POST',
    body: JSON.stringify({ conversation_id: input.conversationId, body: input.body }),
  }, input.userId));
  let conversationId = input.conversationId;
  const answer = await readTextStream(response, onDelta, {
    fallbackError: 'Chat request failed',
    onDone: (event) => { if (typeof event.conversation_id === 'string') conversationId = event.conversation_id; },
  });
  return { answer, conversationId };
}
