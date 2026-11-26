import { createContext, useContext } from 'react';

/**
 * A `(p. 12)` citation in a summary or chat answer. Inside a PDF panel it is a button that
 * opens the viewer at that page; anywhere else it stays plain text.
 */
export const PageJumpContext = createContext<((page: number) => void) | null>(null);

export function PageCitation({ label, page }: { label: string; page: number }) {
  const jump = useContext(PageJumpContext);
  const text = label.replace(/^\(|\)$/g, '');
  if (!jump) return <span className="page-citation static" dir="ltr">{text}</span>;
  return (
    <button type="button" className="page-citation" dir="ltr" title={`Go to page ${page}`} onClick={() => jump(page)}>
      {text}
    </button>
  );
}
