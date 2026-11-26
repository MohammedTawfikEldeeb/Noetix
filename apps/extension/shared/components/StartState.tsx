import type { ReactNode } from 'react';

/**
 * The one empty state of the panel: a headline with its key words highlighted, a sentence on how
 * to fill the space, and at most one action. Set against the page, not boxed in a card.
 */
export function StartState({ title, children, action, busy }: {
  /** Wrap the words to highlight in `<mark>`. */
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  busy?: boolean;
}) {
  return (
    <div className={`start-state${busy ? ' is-busy' : ''}`} role={busy ? 'status' : undefined}>
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {action && <div className="start-state-action">{action}</div>}
    </div>
  );
}
