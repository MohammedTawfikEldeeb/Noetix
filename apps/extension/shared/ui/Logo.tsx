/** The Noetix mark: corner bracket, arched n and the blue dot. Ink follows the theme. */
export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M5 12V5h7" stroke="currentColor" strokeWidth="3.6" fill="none" />
      <path d="M11 28V17.5a6 6 0 0 1 12 0V24" stroke="currentColor" strokeWidth="4.4" fill="none" strokeLinecap="round" />
      <circle cx="23.5" cy="25.5" r="3.6" fill="#1F5FF3" />
    </svg>
  );
}

export function Wordmark() {
  return <span className="wordmark">noetix<span className="dot">.</span></span>;
}
