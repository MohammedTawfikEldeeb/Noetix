import type { ChatQuestionSuggestion } from '../types/chat.types';

const ICONS: ChatQuestionSuggestion['icon'][] = ['idea', 'evidence', 'connection'];

/** Comparable form of a question (case, punctuation and spacing removed). */
export function normalizeSuggestedQuestion(question: string): string {
  return question.toLocaleLowerCase().replace(/[?؟？，،,.!؛:]/g, '').replace(/\s+/g, ' ').trim();
}

/** Exactly three distinct, short, question-shaped suggestions with brief context. */
export function isValidSuggestionSet(value: unknown): value is ChatQuestionSuggestion[] {
  if (!Array.isArray(value) || value.length !== 3) return false;
  const seen = new Set<string>();
  return value.every((item) => {
    if (!item || typeof item.question !== 'string' || typeof item.context !== 'string' || !ICONS.includes(item.icon)) return false;
    const key = normalizeSuggestedQuestion(item.question);
    const contextWords = item.context.split(/\s+/).length;
    if (!key || seen.has(key) || !/[?؟？]$/.test(item.question) || item.question.split(/\s+/).length > 12 || contextWords < 2 || contextWords > 6) return false;
    seen.add(key);
    return true;
  });
}

/** Maps backend questions onto the three icon slots. */
export function toSuggestionSet(questions: Array<{ question?: string; context?: string }>): ChatQuestionSuggestion[] {
  return questions.slice(0, 3).map((item, index) => ({
    question: String(item.question ?? '').trim(),
    context: String(item.context ?? '').trim(),
    icon: ICONS[index]!,
  }));
}
