import { t } from '../i18n';
import { getKv, setKv } from '../storage/sync-kv';
import { IconChat, IconPen, IconSummary } from './icons';

/** The highlight palette: a soft paint for marked text, a strong swatch for buttons. */
export const HIGHLIGHT_COLORS = ['yellow', 'green', 'blue', 'pink', 'purple', 'orange', 'red'] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];
export const PAINT: Record<string, string> = {
  blue: '#9ec5ff',
  yellow: '#ffe58d',
  green: '#a9e7c0',
  pink: '#ffc0d3',
  purple: '#d8b4fe',
  orange: '#fed7aa',
  red: '#fecaca',
};
export const SWATCH: Record<string, string> = {
  blue: '#60a5fa',
  yellow: '#fbbf24',
  green: '#34d399',
  pink: '#f472b6',
  purple: '#a855f7',
  orange: '#fb923c',
  red: '#f87171',
};

const LAST_COLOR = 'noetix.v2.highlightColor';
export const lastColor = (): HighlightColor => {
  const v = getKv(LAST_COLOR);
  return (HIGHLIGHT_COLORS as readonly string[]).includes(v ?? '') ? (v as HighlightColor) : 'yellow';
};

/**
 * What you can do with selected text: ask, explain, note, or highlight it in one of seven colors.
 * It sits above the selection, or below it when there is no room.
 */
export function SelectionMenu(p: {
  x: number;
  y: number;
  bottom: number;
  label?: string;
  onAsk: () => void;
  onExplain: () => void;
  onNote: () => void;
  onHighlight: (color: HighlightColor) => void;
}) {
  const below = p.y < 150;
  const maxWidth = typeof window !== 'undefined' ? window.innerWidth : 800;
  const left = Math.min(Math.max(p.x, 170), Math.max(170, maxWidth - 170));
  const color = lastColor();
  return (
    <div
      className={`selmenu${below ? ' below' : ''}`}
      style={{ left, top: below ? p.bottom : p.y }}
      onMouseDown={(e) => e.preventDefault()}
      role="toolbar"
      aria-label={t('Selected text')}
    >
      {p.label && <div className="selmenu-label">{p.label}</div>}
      <div className="selmenu-actions">
        <button type="button" className="hot" onClick={p.onAsk}>
          <IconChat size={15} />
          {t('Ask')}
        </button>
        <button type="button" onClick={p.onExplain}>
          <IconSummary size={15} />
          {t('Explain')}
        </button>
        <button type="button" onClick={p.onNote}>
          <IconPen size={15} />
          {t('Note')}
        </button>
      </div>
      <div className="selmenu-colors" role="group" aria-label={t('Highlight in a color')}>
        <span>{t('Highlight')}</span>
        {HIGHLIGHT_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            className={`swatch${c === color ? ' last' : ''}`}
            style={{ background: SWATCH[c] }}
            title={t('Highlight in {color}', { color: t(c) })}
            aria-label={t('Highlight in {color}', { color: t(c) })}
            onClick={() => {
              setKv(LAST_COLOR, c);
              p.onHighlight(c);
            }}
          />
        ))}
      </div>
    </div>
  );
}
