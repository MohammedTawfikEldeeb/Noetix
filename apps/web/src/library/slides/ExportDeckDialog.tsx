import { useEffect } from 'react';

/** The "Export" choice: a PDF to share and print, or a PowerPoint file. */
export function ExportDeckDialog({ onPick, onClose }: { onPick: (format: 'pdf' | 'pptx') => void; onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="deck-export-layer" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="deck-export-card" role="dialog" aria-modal="true" aria-labelledby="deck-export-title">
        <span className="deck-kicker">EXPORT</span>
        <h3 id="deck-export-title">Take these slides with you</h3>
        <div className="deck-export-options">
          <button type="button" className="deck-export-option" onClick={() => onPick('pdf')}>
            <span className="deck-export-badge is-pdf">PDF</span>
            <strong>PDF document</strong>
            <small>Easy to share and print. Links stay clickable.</small>
          </button>
          <button type="button" className="deck-export-option" onClick={() => onPick('pptx')}>
            <span className="deck-export-badge is-pptx">PPTX</span>
            <strong>PowerPoint</strong>
            <small>Opens in PowerPoint, Keynote and Google Slides.</small>
          </button>
        </div>
        <button type="button" className="deck-export-cancel" onClick={onClose}>Not now</button>
      </div>
    </div>
  );
}
