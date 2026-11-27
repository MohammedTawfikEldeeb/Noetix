/**
 * What the chat can help with, shown above an empty conversation. They are descriptions, not
 * buttons: nothing is sent from them. `marked` is the part of the title drawn as highlighted.
 */
export interface ChatStarter {
  color: 'yellow' | 'green' | 'blue';
  lead: string;
  marked: string;
  hint: string;
}

const starters = (source: 'page' | 'video'): ChatStarter[] => [
  { color: 'yellow', lead: 'Find the', marked: source === 'page' ? 'main argument' : 'main idea', hint: `What the ${source} claims, and why it matters` },
  { color: 'green', lead: 'Pull out the', marked: 'takeaways', hint: 'Key concepts you can put to use' },
  { color: 'blue', lead: 'Untangle the', marked: 'hardest part', hint: 'The most complex idea, in simple words' },
];

export const PAGE_STARTERS = starters('page');
export const VIDEO_STARTERS = starters('video');

export function ChatStarterList({ items }: { items: ChatStarter[] }) {
  return (
    <ul className="chat-start-list">
      {items.map((item) => (
        <li key={item.marked} className={`chat-start-row is-${item.color}`}>
          <span className="chat-start-title">{item.lead} <mark>{item.marked}</mark></span>
          <small>{item.hint}</small>
        </li>
      ))}
    </ul>
  );
}
