import { ArrowRight } from 'lucide-react';

/** The openers offered for any page or video. `marked` is the part of the title drawn as highlighted. */
export interface ChatStarter {
  color: 'yellow' | 'green' | 'blue';
  lead: string;
  marked: string;
  hint: string;
  prompt: string;
}

const starters = (source: 'page' | 'video'): ChatStarter[] => [
  { color: 'yellow', lead: 'Find the', marked: source === 'page' ? 'main argument' : 'main idea', hint: `What the ${source} claims, and why it matters`, prompt: source === 'page' ? 'What is the main argument and why does it matter?' : 'What is the main idea of this video, and why does it matter?' },
  { color: 'green', lead: 'Pull out the', marked: 'takeaways', hint: 'Key concepts you can put to use', prompt: 'Break down the key concepts and practical takeaways.' },
  { color: 'blue', lead: 'Untangle the', marked: 'hardest part', hint: 'The most complex idea, in simple words', prompt: `Explain the most complex part of this ${source} simply.` },
];

export const PAGE_STARTERS = starters('page');
export const VIDEO_STARTERS = starters('video');

export function ChatStarterList({ items, disabled, onSelect }: { items: ChatStarter[]; disabled: boolean; onSelect: (prompt: string) => void }) {
  return (
    <div className="chat-start-list">
      {items.map((item) => (
        <button key={item.prompt} type="button" className={`chat-start-row is-${item.color}`} onClick={() => onSelect(item.prompt)} disabled={disabled}>
          <span><span className="chat-start-title">{item.lead} <mark>{item.marked}</mark></span><small>{item.hint}</small></span>
          <ArrowRight size={14} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
