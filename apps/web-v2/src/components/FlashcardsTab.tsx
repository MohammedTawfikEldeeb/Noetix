import { CostTag } from './Credits';
import { itemChars } from '../lib/credits';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatDate, t } from '../i18n';
import {
  addCard, deleteCard, deleteFlashSet, getFlashSet, listFlashSets, streamFlashcards, updateCard,
  type FlashSet, type Flashcard, type ItemDetail,
} from '../lib/api';
import { GenProgress, serverStage } from './GenProgress';
import { IconCards, IconChevronLeft, IconChevronRight, IconPen, IconPlus, IconRefresh, IconTrash, IconX } from './icons';
import { SourceLink } from './QuizTab';
import { ErrorNote, Stage } from './ui';

type Count = 10 | 20 | 30;
type View =
  | { kind: 'list' }
  | { kind: 'making'; stage: string; made: number; total: number }
  | { kind: 'study'; set: FlashSet }
  | { kind: 'browse'; set: FlashSet };

/** Flashcard sets made from this video or PDF. */
export function FlashcardsTab({ item, sourceWord, onSeek }: { item: ItemDetail | null; sourceWord: string; onSeek?: (s: number) => void }) {
  const [sets, setSets] = useState<FlashSet[] | null>(null);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [error, setError] = useState<unknown>(null);
  const [count, setCount] = useState<Count>(20);
  const [wishes, setWishes] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const abort = useRef<AbortController | null>(null);

  const reload = useCallback(() => {
    if (!item) return;
    listFlashSets(item.id).then(setSets).catch(setError);
  }, [item]);

  useEffect(() => {
    if (!item) return;
    setSets(null);
    setView({ kind: 'list' });
    reload();
    return () => abort.current?.abort();
  }, [item, reload]);

  const make = async () => {
    if (!item) return;
    setError(null);
    abort.current = new AbortController();
    setView({ kind: 'making', stage: t('Starting…'), made: 0, total: count });
    try {
      const set = await streamFlashcards({ contentId: item.id, count, instructions: wishes }, {
        onStage: (m) => setView((v) => (v.kind === 'making' ? { ...v, stage: serverStage(m) } : v)),
        onCard: (i) => setView((v) => (v.kind === 'making' ? { ...v, made: i + 1 } : v)),
        onReset: () => setView((v) => (v.kind === 'making' ? { ...v, made: 0 } : v)),
      }, abort.current.signal);
      setSets((list) => [set, ...(list ?? [])]);
      setWishes('');
      setFormOpen(false);
      setView({ kind: 'study', set });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(e);
      setView({ kind: 'list' });
    }
  };

  const remove = async (set: FlashSet) => {
    if (!window.confirm(t('Delete “{title}”? This can’t be undone.', { title: set.title }))) return;
    try {
      await deleteFlashSet(set.id);
      setSets((list) => (list ?? []).filter((s) => s.id !== set.id));
    } catch (e) { setError(e); }
  };

  const back = () => { setView({ kind: 'list' }); reload(); };

  if (!item || (sets === null && !error)) return <div className="panel-body"><Stage text={t('Loading…')} /></div>;

  if (view.kind === 'making') {
    return (
      <div className="panel-body">
        <GenProgress stage={view.stage} made={view.made} total={view.total} label={(d, n) => t('{done} of {total} cards', { done: d, total: n })} />
        <button type="button" className="btn sm" style={{ alignSelf: 'center' }} onClick={() => abort.current?.abort()}>{t('Cancel')}</button>
      </div>
    );
  }
  if (view.kind === 'study') return <Deck set={view.set} onBack={back} onBrowse={() => setView({ kind: 'browse', set: view.set })} onSeek={onSeek} />;
  if (view.kind === 'browse') return <Browse setId={view.set.id} onBack={back} onStudy={(set) => setView({ kind: 'study', set })} onSeek={onSeek} />;

  const form = (
    <div className="study-form">
      <div className="study-form-row">
        <span>{t('Cards')}</span>
        <div className="seg" role="group" aria-label={t('Cards')}>
          {([10, 20, 30] as Count[]).map((n) => <button key={n} type="button" aria-pressed={count === n} onClick={() => setCount(n)}>{n}</button>)}
        </div>
      </div>
      <input className="input" value={wishes} maxLength={600} onChange={(e) => setWishes(e.target.value)}
        placeholder={t('Optional: what to focus on (e.g. definitions, dates)')} aria-label={t('What to focus on')} />
      <button type="button" className="btn primary" onClick={() => void make()}><IconCards size={16} />{t('Make flashcards')}<CostTag action="flashcards" chars={itemChars(item)} /></button>
    </div>
  );

  return (
    <div className="panel-body">
      <ErrorNote error={error} />
      {sets && sets.length === 0 ? (
        <div className="empty study-empty">
          <span className="study-icon"><IconCards size={26} /></span>
          <h3>{t('Remember it for good')}</h3>
          <p>{sourceWord === 'video' ? t('Noetix turns this video into flashcards. Tap a card to flip it and check your answer.') : t('Noetix turns this PDF into flashcards. Tap a card to flip it and check your answer.')}</p>
          {form}
        </div>
      ) : (
        <>
          <div className="slides-tab-head">
            <b>{sets?.length === 1 ? t('1 flashcard set') : t('{n} flashcard sets', { n: sets?.length ?? 0 })}</b>
            <button type="button" className="btn primary sm" onClick={() => setFormOpen((v) => !v)} aria-expanded={formOpen}><IconCards size={15} />{t('New set')}</button>
          </div>
          {formOpen && form}
          <div className="study-list">
            {(sets ?? []).map((s) => (
              <div key={s.id} className="study-row">
                <button type="button" className="study-row-main" onClick={() => setView({ kind: 'study', set: s })}>
                  <b>{s.title}</b>
                  <small>{t('{n} cards', { n: s.cardCount })} · {formatDate(s.updatedAt)}</small>
                </button>
                <button type="button" className="icon-btn" aria-label={t('Edit cards')} title={t('Edit cards')} onClick={() => setView({ kind: 'browse', set: s })}><IconPen size={15} /></button>
                <button type="button" className="icon-btn" aria-label={t('Delete')} title={t('Delete')} onClick={() => void remove(s)}><IconTrash size={15} /></button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** The set as a stack of cards: tap a card to flip it and see the answer, then move to the next one. */
function Deck({ set, onBack, onBrowse, onSeek }: { set: FlashSet; onBack: () => void; onBrowse: () => void; onSeek?: (s: number) => void }) {
  const [cards, setCards] = useState<Flashcard[] | null>(null);
  const [at, setAt] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => { getFlashSet(set.id).then((s) => setCards(s.cards)).catch(setError); }, [set.id]);

  const total = cards?.length ?? 0;
  const go = useCallback((step: number) => {
    if (!total) return;
    setFlipped(false);
    setAt((i) => (i + step + total) % total);
  }, [total]);
  const shuffle = () => {
    setCards((list) => {
      const next = [...(list ?? [])];
      for (let i = next.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [next[i], next[j]] = [next[j], next[i]]; }
      return next;
    });
    setAt(0);
    setFlipped(false);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const rtl = document.documentElement.dir === 'rtl';
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setFlipped((f) => !f); }
      else if (e.key === 'ArrowRight') go(rtl ? -1 : 1);
      else if (e.key === 'ArrowLeft') go(rtl ? 1 : -1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  const card = cards?.[at];
  return (
    <div className="panel-body">
      <div className="quiz-top">
        <button type="button" className="icon-btn" onClick={onBack} aria-label={t('Back to sets')} title={t('Back to sets')}><IconX size={16} /></button>
        <b className="fc-title" dir="auto">{set.title}</b>
        <button type="button" className="icon-btn" onClick={onBrowse} aria-label={t('Edit cards')} title={t('Edit cards')}><IconPen size={15} /></button>
      </div>
      <ErrorNote error={error} />
      {!cards ? !error && <Stage text={t('Loading…')} /> : !card ? (
        <div className="empty study-empty"><p>{t('This set has no cards yet.')}</p><button type="button" className="btn" onClick={onBrowse}><IconPlus size={16} />{t('Add a card')}</button></div>
      ) : (
        <>
          <button key={card.id} type="button" dir={set.dir} className={`fc-flip${flipped ? ' flipped' : ''}`} onClick={() => setFlipped((f) => !f)}
            aria-label={flipped ? t('Show the question') : t('Show the answer')}>
            <span className="fc-face fc-face-front">
              <small>{t('Question')}</small>
              <span className="fc-front">{card.front}</span>
              <em>{t('Tap to flip')}</em>
            </span>
            <span className="fc-face fc-face-back">
              <small>{t('Answer')}</small>
              <span className="fc-back">{card.back}</span>
            </span>
          </button>
          {flipped && card.src && <div style={{ display: 'flex', justifyContent: 'center' }}><SourceLink src={card.src} onSeek={onSeek} /></div>}
          <div className="fc-nav">
            <button type="button" className="icon-btn" onClick={() => go(-1)} aria-label={t('Previous card')} title={t('Previous card')}><IconChevronLeft size={18} className="flip-rtl" /></button>
            <span>{t('{done} of {total}', { done: at + 1, total })}</span>
            <button type="button" className="icon-btn" onClick={() => go(1)} aria-label={t('Next card')} title={t('Next card')}><IconChevronRight size={18} className="flip-rtl" /></button>
          </div>
          <div className="fc-dots" aria-hidden="true"><i style={{ width: `${((at + 1) / total) * 100}%` }} /></div>
          <button type="button" className="btn sm" style={{ alignSelf: 'center' }} onClick={shuffle}><IconRefresh size={14} />{t('Shuffle')}</button>
        </>
      )}
    </div>
  );
}

/** Every card of a set: edit either side, delete, or write a new one. */
function Browse({ setId, onBack, onStudy, onSeek }: { setId: string; onBack: () => void; onStudy: (s: FlashSet) => void; onSeek?: (s: number) => void }) {
  const [set, setSet] = useState<FlashSet | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState({ front: '', back: '' });
  const [adding, setAdding] = useState(false);

  useEffect(() => { getFlashSet(setId).then(setSet).catch(setError); }, [setId]);

  const save = async (card: Flashcard) => {
    try {
      const next = await updateCard(card, { front: draft.front.trim(), back: draft.back.trim() });
      setSet((s) => s && { ...s, cards: s.cards.map((c) => (c.id === card.id ? next : c)) });
      setEditing(null);
    } catch (e) { setError(e); }
  };
  const create = async () => {
    if (!set || !draft.front.trim() || !draft.back.trim()) return;
    try {
      const card = await addCard(set.id, draft.front.trim(), draft.back.trim());
      setSet((s) => s && { ...s, cards: [...s.cards, card], cardCount: s.cardCount + 1 });
      setDraft({ front: '', back: '' });
      setAdding(false);
    } catch (e) { setError(e); }
  };
  const remove = async (card: Flashcard) => {
    try {
      await deleteCard(card);
      setSet((s) => s && { ...s, cards: s.cards.filter((c) => c.id !== card.id), cardCount: s.cardCount - 1 });
    } catch (e) { setError(e); }
  };

  const editor = (onSave: () => void, onCancel: () => void) => (
    <div className="fc-edit">
      <textarea className="textarea" rows={2} maxLength={500} value={draft.front} placeholder={t('Front: a question or term')} aria-label={t('Front')} onChange={(e) => setDraft({ ...draft, front: e.target.value })} />
      <textarea className="textarea" rows={3} maxLength={1000} value={draft.back} placeholder={t('Back: the answer')} aria-label={t('Back')} onChange={(e) => setDraft({ ...draft, back: e.target.value })} />
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button type="button" className="btn sm" onClick={onCancel}>{t('Cancel')}</button>
        <button type="button" className="btn primary sm" disabled={!draft.front.trim() || !draft.back.trim()} onClick={onSave}>{t('Save')}</button>
      </div>
    </div>
  );

  return (
    <div className="panel-body" dir={set?.dir}>
      <div className="quiz-top">
        <button type="button" className="icon-btn" onClick={onBack} aria-label={t('Back to sets')} title={t('Back to sets')}><IconX size={16} /></button>
        <b className="fc-title">{set?.title}</b>
        {set && <button type="button" className="btn primary sm" onClick={() => onStudy(set)}>{t('Study')}</button>}
      </div>
      <ErrorNote error={error} />
      {!set ? !error && <Stage text={t('Loading…')} /> : (
        <>
          <div className="study-list">
            {set.cards.map((c) => editing === c.id ? <div key={c.id}>{editor(() => void save(c), () => setEditing(null))}</div> : (
              <div key={c.id} className="fc-row">
                <div className="fc-row-text"><b>{c.front}</b><span>{c.back}</span><SourceLink src={c.src} onSeek={onSeek} /></div>
                <button type="button" className="icon-btn sm" aria-label={t('Edit')} title={t('Edit')} onClick={() => { setEditing(c.id); setDraft({ front: c.front, back: c.back }); setAdding(false); }}><IconPen size={14} /></button>
                <button type="button" className="icon-btn sm" aria-label={t('Delete')} title={t('Delete')} onClick={() => void remove(c)}><IconTrash size={14} /></button>
              </div>
            ))}
          </div>
          {adding ? editor(() => void create(), () => setAdding(false)) : (
            <button type="button" className="btn" onClick={() => { setAdding(true); setEditing(null); setDraft({ front: '', back: '' }); }}><IconPlus size={16} />{t('Add a card')}</button>
          )}
        </>
      )}
    </div>
  );
}
