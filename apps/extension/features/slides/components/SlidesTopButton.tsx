/** The topbar's "Make slides" button; with decks already made it shows how many. */
export function SlidesTopButton({ count, disabled, title, onClick }: {
  count: number;
  disabled?: boolean;
  title: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className="topbar-pill topbar-pill-slides" title={title} aria-label={title} disabled={disabled} onClick={onClick}>
      <svg className="topbar-pill-glyph" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true"><rect x="4.5" y="2" width="11" height="8" rx="1.5"/><rect x="2" y="6" width="11" height="8" rx="1.5" fill="#1c1c19"/><path d="M5 10h5M5 12h3" strokeLinecap="round"/></svg>
      <span>Make slides</span>
      {count > 0 && <span className="topbar-pill-count">{count > 9 ? '9+' : count}</span>}
    </button>
  );
}
