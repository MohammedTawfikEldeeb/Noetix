export type ChatRole = 'user' | 'assistant';

export type ChatMessageItem = {
  role: ChatRole;
  body: string;
};

export type ParsedUserMessage = {
  quote?: string;
  question: string;
};

/** Conversation metadata (backend `conversations`), without its messages. */
export type ConversationSummary = {
  id: string;
  title?: string | null;
  updated_at?: string;
};

export type ChatQuestionSuggestion = {
  question: string;
  context: string;
  icon: 'idea' | 'evidence' | 'connection';
};
