import { ArrowUpRight, BookOpen, MessageCircle, Sparkles } from 'lucide-react';
import { containsArabic } from '../../../shared/utils/text';
import type { ChatQuestionSuggestion } from '../types/chat.types';

export function ChatQuestionCards({
  suggestions,
  disabled,
  className = '',
  onSelect,
}: {
  suggestions: ChatQuestionSuggestion[];
  disabled: boolean;
  className?: string;
  onSelect: (question: string) => void;
}) {
  return <div className={`chat-prompts ${className}`.trim()}>{suggestions.map((suggestion) => {
    const Icon = suggestion.icon === 'idea' ? Sparkles : suggestion.icon === 'evidence' ? BookOpen : MessageCircle;
    const direction = containsArabic(`${suggestion.question} ${suggestion.context}`) ? 'rtl' : 'ltr';
    return <button className="chat-prompt" dir={direction} key={suggestion.question} disabled={disabled} onClick={() => onSelect(suggestion.question)}>
      <span className="chat-prompt-icon"><Icon size={15}/></span>
      <span><strong>{suggestion.question}</strong><small>{suggestion.context}</small></span>
      <ArrowUpRight size={14}/>
    </button>;
  })}</div>;
}
