export type ChatRole = 'user' | 'assistant';

export type ChatMessageItem = {
  role: ChatRole;
  body: string;
};

export type ParsedUserMessage = {
  quote?: string;
  question: string;
};
