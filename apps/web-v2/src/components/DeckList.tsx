import { formatDate, t } from '../i18n';
import type { SavedDeck } from '../lib/api';
import { Link } from '../lib/router';
import { SlideFrame, useWidth } from '../slides/SlideFrame';

/** Decks as cards with their cover slide; a card opens the deck in the editor. */
export function DeckList({ decks, showSource = false, min = 220 }: { decks: SavedDeck[]; showSource?: boolean; min?: number }) {
  return (
    <div className="deck-list" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${min}px, 100%), 1fr))` }}>
      {decks.map((d) => <DeckCard key={d.id} deck={d} showSource={showSource} />)}
    </div>
  );
}

function DeckCard({ deck: d, showSource }: { deck: SavedDeck; showSource: boolean }) {
  const [ref, width] = useWidth();
  return (
    <Link to={`/slides/${d.id}`} className="deck-card">
      <span className="deck-thumb" ref={ref}>{width > 0 && <SlideFrame deck={d.deck} index={0} width={width} />}</span>
      <span className="deck-info">
        <b title={d.deck.title}>{d.deck.title || t('Your slides')}</b>
        {showSource && d.deck.source && <span className="deck-src" title={d.deck.source}>{d.deck.source}</span>}
        <small>{t('{n} slides', { n: d.slideCount ?? d.deck.slides.length })}{d.updatedAt ? ` · ${formatDate(d.updatedAt)}` : ''}</small>
      </span>
    </Link>
  );
}
