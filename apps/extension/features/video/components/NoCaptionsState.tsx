/**
 * The apology shown when a video has no captions: a sad little video player, centered, saying
 * sorry and what that means for the open tab.
 */
export function NoCaptionsState({ children }: { children: string }) {
  return (
    <div className="start-state no-captions">
      <svg viewBox="0 0 160 124" width="160" height="124" aria-hidden="true">
        <ellipse className="no-captions-shadow" cx="80" cy="115" rx="48" ry="5" />
        <g className="no-captions-player">
          <rect className="no-captions-screen" x="22" y="14" width="116" height="88" rx="18" />
          {/* Worried brows, eyes, a frown and one tear. */}
          <path className="no-captions-line" d="M48 46l14-6M112 46l-14-6M65 77q15-13 30 0" />
          <circle className="no-captions-eye" cx="58" cy="56" r="4.5" />
          <circle className="no-captions-eye" cx="102" cy="56" r="4.5" />
          <path className="no-captions-tear" d="M105 63c4 6 6 9 6 12a6 6 0 0 1-12 0c0-3 2-6 6-12z" />
        </g>
      </svg>
      <h2>We’re <mark>so sorry</mark></h2>
      <p>{children}</p>
    </div>
  );
}
