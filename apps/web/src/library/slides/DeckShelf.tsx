import { useState } from 'react';
import { Pencil, Play, Presentation, Trash2 } from 'lucide-react';
import { THEME_INFO } from '@noetix/slides';
import { deleteDeck, itemPath, type SavedDeck } from './decks.api';
import { SlideFrame } from './SlideFrame';

/** The Slides tab of a library item: its decks, each opening the editor or the presentation. */
export default function DeckShelf({ token, sourceType, sourceId, decks, onChanged }: {
  token: string;
  sourceType: string;
  sourceId: string;
  decks: SavedDeck[] | null;
  onChanged: (decks: SavedDeck[]) => void;
}) {
  const [confirm, setConfirm] = useState<string | null>(null);
  const [error, setError] = useState('');

  if (decks === null) return <div className="deck-empty">Loading slides…</div>;
  if (!decks.length) {
    return (
      <div className="deck-empty deck-shelf-empty">
        <Presentation size={22}/>
        <strong>No slides yet</strong>
        <span>Open this {sourceType === 'youtube' ? 'video' : sourceType === 'pdf' ? 'PDF' : 'page'} with the Noetix extension and press <b>Make slides</b>. The deck shows up here, ready to edit and present.</span>
      </div>
    );
  }

  const base = `${itemPath(sourceType, sourceId)}/slides`;
  return (
    <div className="deck-shelf">
      {error && <div className="inline-error" role="alert">{error}</div>}
      <ul className="deck-shelf-list">
        {decks.map((item) => (
          <li key={item.id} className="deck-card">
            <a className="deck-card-cover" href={`${base}/${encodeURIComponent(item.id)}`} aria-label={`Edit ${item.deck.title}`}>
              <SlideFrame deck={item.deck} index={0} width={264} className="deck-thumb"/>
            </a>
            <div className="deck-card-body">
              <strong dir="auto">{item.deck.title}</strong>
              <small>{item.slideCount} slides · {THEME_INFO[item.deck.theme].name} · {new Date(item.updatedAt).toLocaleDateString()}</small>
              <div className="deck-card-actions">
                <a className="deck-btn is-primary" href={`${base}/${encodeURIComponent(item.id)}`}><Pencil size={13}/>Edit</a>
                <a className="deck-btn" href={`${base}/${encodeURIComponent(item.id)}/present`}><Play size={13}/>Present</a>
                {confirm === item.id
                  ? <button type="button" className="deck-btn deck-delete is-confirm" onClick={() => {
                      setConfirm(null);
                      deleteDeck(token, item.id).then(() => onChanged(decks.filter((deck) => deck.id !== item.id)))
                        .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Could not delete these slides.'));
                    }}>Delete for good?</button>
                  : <button type="button" className="deck-btn deck-delete" onClick={() => setConfirm(item.id)} aria-label="Delete deck"><Trash2 size={13}/></button>}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
