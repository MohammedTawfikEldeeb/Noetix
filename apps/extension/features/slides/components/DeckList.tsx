import type { SavedDeck } from '../../../shared/api/api';
import { formatDate, t } from '../../../shared/i18n';
import { openWebPath } from '../../../shared/utils/web-links';
import { SlideFrame, useElementWidth } from './SlideFrame';

/** Decks as cards with their cover slide; a card opens the deck inline or in the web editor. */
export function DeckList({
  decks,
  showSource = false,
  min = 220,
  onSelect,
}: {
  decks: SavedDeck[];
  showSource?: boolean;
  min?: number;
  onSelect?: (deck: SavedDeck) => void;
}) {
  return (
    <div className="deck-list" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${min}px, 100%), 1fr))` }}>
      {decks.map((d) => (
        <DeckCard key={d.id} deck={d} showSource={showSource} onSelect={onSelect} />
      ))}
    </div>
  );
}

function DeckCard({
  deck: d,
  showSource,
  onSelect,
}: {
  deck: SavedDeck;
  showSource: boolean;
  onSelect?: (deck: SavedDeck) => void;
}) {
  const [ref, width] = useElementWidth();
  const handleClick = () => {
    if (onSelect) onSelect(d);
    else openWebPath(`/slides/${encodeURIComponent(d.id)}`);
  };
  return (
    <button type="button" className="deck-card" style={{ textAlign: 'start' }} onClick={handleClick}>
      <span className="deck-thumb" ref={ref as React.RefObject<HTMLSpanElement>}>
        {width > 0 && <SlideFrame deck={d.deck} index={0} width={width} />}
      </span>
      <span className="deck-info">
        <b title={d.deck.title}>{d.deck.title || t('Your slides')}</b>
        {showSource && d.deck.source && (
          <span className="deck-src" title={d.deck.source}>
            {d.deck.source}
          </span>
        )}
        <small>
          {t('{n} slides', { n: d.slideCount ?? d.deck.slides.length })}
          {d.updatedAt ? ` · ${formatDate(d.updatedAt)}` : ''}
        </small>
      </span>
    </button>
  );
}
