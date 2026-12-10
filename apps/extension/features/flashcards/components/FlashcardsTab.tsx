import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  addCard,
  ApiError,
  deleteCard,
  deleteFlashSet,
  findRunningJob,
  getFlashSet,
  listFlashSets,
  rateCard,
  stopJob,
  streamFlashcards,
  updateCard,
  type FlashSet,
  type Flashcard,
  type ItemDetail,
  type Rating,
} from '../../../shared/api/api';
import { GenProgress, serverStage } from '../../../shared/components/GenProgress';
import { formatDate, t } from '../../../shared/i18n';
import {
  IconCards,
  IconChevronLeft,
  IconChevronRight,
  IconPen,
  IconPlus,
  IconRefresh,
  IconTrash,
  IconX,
} from '../../../shared/ui/icons';
import { ErrorNote, Modal, Skeleton } from '../../../shared/ui/ui';
import { CostTag } from '../../credits/components/Credits';
import { itemChars } from '../../credits/services/credits.store';
import { SourceLink } from '../../quizzes/components/QuizTab';
import { comesBack, missedCards } from '../utils/flashcards.utils';

type Count = 10 | 20 | 30;
type View =
  | { kind: 'list' }
  | { kind: 'making'; stage: string; made: number; total: number }
  | { kind: 'study'; set: FlashSet }
  | { kind: 'browse'; set: FlashSet };

/** Flashcard sets made from this video, PDF, or web page. */
export function FlashcardsTab({
  item,
  sourceWord,
  onSeek,
  onJumpPage,
}: {
  item: ItemDetail | null;
  sourceWord: string;
  onSeek?: (s: number) => void;
  onJumpPage?: (p: number) => void;
}) {
  const [sets, setSets] = useState<FlashSet[] | null>(null);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [error, setError] = useState<unknown>(null);
  const [count, setCount] = useState<Count>(20);
  const [wishes, setWishes] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<FlashSet | null>(null);
  const abort = useRef<AbortController | null>(null);
  const jobId = useRef<string | null>(null);

  const reload = useCallback(() => {
    if (!item) return;
    listFlashSets(item.id).then(setSets).catch(setError);
  }, [item]);

  useEffect(() => {
    if (!item) return;
    setSets(null);
    setView({ kind: 'list' });
    reload();
    // Cards still being made (the panel was closed or reloaded): show their progress again.
    let live = true;
    void findRunningJob(item.id, 'flashcards').then((id) => {
      if (id && live) void make(id);
    });
    // Leaving only stops watching: the cards keep being made and are saved.
    return () => {
      live = false;
      abort.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item, reload]);

  /** Makes a new set, or with `resume` follows one already being made. */
  const make = async (resume?: string) => {
    if (!item) return;
    setError(null);
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    jobId.current = resume ?? null;
    setView({ kind: 'making', stage: resume ? t('Still writing your flashcards…') : t('Starting…'), made: 0, total: resume ? 20 : count });
    try {
      const set = await streamFlashcards(
        { contentId: item.id, count, instructions: wishes },
        {
          onJob: (id, total) => {
            jobId.current = id;
            if (total) setView((v) => (v.kind === 'making' ? { ...v, total } : v));
          },
          onStage: (m) => setView((v) => (v.kind === 'making' ? { ...v, stage: serverStage(m) } : v)),
          onCard: (i) => setView((v) => (v.kind === 'making' ? { ...v, made: i + 1 } : v)),
          onReset: () => setView((v) => (v.kind === 'making' ? { ...v, made: 0 } : v)),
        },
        controller.signal,
        resume,
      );
      jobId.current = null;
      setSets((list) => [set, ...(list ?? []).filter((x) => x.id !== set.id)]);
      setWishes('');
      setFormOpen(false);
      setView({ kind: 'study', set });
    } catch (e) {
      if (controller.signal.aborted) return;
      // Followed a job that ended while away: its result, if any, is in the list.
      if (resume && e instanceof ApiError && e.status === 404) reload();
      else setError(e);
      setView({ kind: 'list' });
    }
  };

  const cancel = () => {
    abort.current?.abort();
    if (jobId.current) void stopJob(jobId.current);
    jobId.current = null;
    setView({ kind: 'list' });
  };

  const remove = async (set: FlashSet) => {
    setConfirmDelete(null);
    try {
      await deleteFlashSet(set.id);
      setSets((list) => (list ?? []).filter((s) => s.id !== set.id));
    } catch (e) {
      setError(e);
    }
  };

  const back = () => {
    setView({ kind: 'list' });
    reload();
  };

  if (!item || (sets === null && !error)) {
    return (
      <div className="panel-body">
        <Skeleton shape="rows" count={3} />
      </div>
    );
  }

  if (view.kind === 'making') {
    return (
      <div className="panel-body">
        <GenProgress
          stage={view.stage}
          made={view.made}
          total={view.total}
          label={(d, n) => t('{done} of {total} cards', { done: d, total: n })}
        />
        <button type="button" className="btn sm" style={{ alignSelf: 'center' }} onClick={cancel}>
          {t('Cancel')}
        </button>
      </div>
    );
  }
  if (view.kind === 'study') {
    return (
      <Deck
        set={view.set}
        onBack={back}
        onBrowse={() => setView({ kind: 'browse', set: view.set })}
        onSeek={onSeek}
        onJumpPage={onJumpPage}
      />
    );
  }
  if (view.kind === 'browse') {
    return (
      <Browse
        setId={view.set.id}
        onBack={back}
        onStudy={(set) => setView({ kind: 'study', set })}
        onSeek={onSeek}
        onJumpPage={onJumpPage}
      />
    );
  }

  const form = (
    <div className="study-form">
      <div className="study-form-row">
        <span>{t('Cards')}</span>
        <div className="seg" role="group" aria-label={t('Cards')}>
          {([10, 20, 30] as Count[]).map((n) => (
            <button key={n} type="button" aria-pressed={count === n} onClick={() => setCount(n)}>
              {n}
            </button>
          ))}
        </div>
      </div>
      <input
        className="input"
        value={wishes}
        maxLength={600}
        onChange={(e) => setWishes(e.target.value)}
        placeholder={t('Optional: what to focus on (e.g. definitions, dates)')}
        aria-label={t('What to focus on')}
      />
      <button type="button" className="btn primary" onClick={() => void make()}>
        <IconCards size={16} />
        {t('Make flashcards')}
        <CostTag action="flashcards" chars={itemChars(item)} />
      </button>
    </div>
  );

  const emptyDesc =
    sourceWord === 'video'
      ? t('Noetix turns this video into flashcards. Tap a card to flip it and check your answer.')
      : sourceWord === 'webpage'
        ? t('Noetix turns this page into flashcards. Tap a card to flip it and check your answer.')
        : t('Noetix turns this PDF into flashcards. Tap a card to flip it and check your answer.');

  return (
    <div className="panel-body">
      <ErrorNote error={error} />
      {sets && sets.length === 0 ? (
        <div className="empty study-empty">
          <span className="study-icon">
            <IconCards size={26} />
          </span>
          <h3>{t('Remember it for good')}</h3>
          <p>{emptyDesc}</p>
          {form}
        </div>
      ) : (
        <>
          <div className="slides-tab-head">
            <b>{sets?.length === 1 ? t('1 flashcard set') : t('{n} flashcard sets', { n: sets?.length ?? 0 })}</b>
            <button type="button" className="btn primary sm" onClick={() => setFormOpen((v) => !v)} aria-expanded={formOpen}>
              <IconCards size={15} />
              {t('New set')}
            </button>
          </div>
          {formOpen && form}
          <div className="study-list">
            {(sets ?? []).map((s) => (
              <div key={s.id} className="study-row">
                <button type="button" className="study-row-main" onClick={() => setView({ kind: 'study', set: s })}>
                  <b>{s.title}</b>
                  <small>
                    {t('{n} cards', { n: s.cardCount })} · {formatDate(s.updatedAt)}
                  </small>
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t('Edit cards')}
                  title={t('Edit cards')}
                  onClick={() => setView({ kind: 'browse', set: s })}
                >
                  <IconPen size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t('Delete')}
                  title={t('Delete')}
                  onClick={() => setConfirmDelete(s)}
                >
                  <IconTrash size={15} />
                </button>
              </div>
            ))}
          </div>
        </>
      )}
      {confirmDelete && (
        <Modal title={t('Delete flashcard set')} onClose={() => setConfirmDelete(null)}>
          <p style={{ margin: 0, color: 'var(--muted)' }}>
            {t('Delete “{title}”? This can’t be undone.', { title: confirmDelete.title })}
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setConfirmDelete(null)}>
              {t('Cancel')}
            </button>
            <button type="button" className="btn danger" onClick={() => void remove(confirmDelete)}>
              {t('Delete')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

const RATINGS: { id: Rating; label: string; key: string }[] = [
  { id: 'again', label: 'Again', key: '1' },
  { id: 'hard', label: 'Hard', key: '2' },
  { id: 'good', label: 'Good', key: '3' },
  { id: 'easy', label: 'Easy', key: '4' },
];

type Motion = 'next' | 'prev' | Rating;

function Deck({
  set,
  onBack,
  onBrowse,
  onSeek,
  onJumpPage,
}: {
  set: FlashSet;
  onBack: () => void;
  onBrowse: () => void;
  onSeek?: (s: number) => void;
  onJumpPage?: (p: number) => void;
}) {
  const [all, setAll] = useState<Flashcard[] | null>(null);
  const [cards, setCards] = useState<Flashcard[] | null>(null);
  const [at, setAt] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [results, setResults] = useState<Record<string, Rating>>({});
  const [leaving, setLeaving] = useState<Motion | null>(null);
  const [entering, setEntering] = useState<'next' | 'prev'>('next');
  const [finished, setFinished] = useState(false);
  const [drag, setDrag] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const pointer = useRef<{ x: number; moved: boolean } | null>(null);
  const rtl = set.dir === 'rtl';

  useEffect(() => {
    getFlashSet(set.id)
      .then((s) => {
        setAll(s.cards);
        setCards(s.cards);
      })
      .catch(setError);
  }, [set.id]);

  const total = cards?.length ?? 0;
  const move = useCallback(
    (motion: Motion, step: number) => {
      if (!total || leaving) return;
      setLeaving(motion);
      window.setTimeout(() => {
        setFlipped(false);
        setEntering(step < 0 ? 'prev' : 'next');
        setLeaving(null);
        setDrag(0);
        setAt((i) => {
          const next = i + step;
          if (step > 0 && next >= total && motion !== 'next') {
            setFinished(true);
            return i;
          }
          return (next + total) % total;
        });
      }, 260);
    },
    [total, leaving],
  );

  const rate = useCallback(
    (rating: Rating) => {
      const card = cards?.[at];
      if (!card || leaving) return;
      setResults((r) => ({ ...r, [card.id]: rating }));
      rateCard(card, rating).catch(setError);
      move(rating, 1);
    },
    [cards, at, leaving, move],
  );

  const restart = (only?: Flashcard[]) => {
    setCards(only ?? all);
    setResults({});
    setAt(0);
    setFlipped(false);
    setFinished(false);
    setEntering('next');
  };
  const shuffle = () => {
    setCards((list) => {
      const next = [...(list ?? [])];
      for (let i = next.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [next[i], next[j]] = [next[j]!, next[i]!];
      }
      return next;
    });
    setAt(0);
    setFlipped(false);
    setEntering('next');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (finished || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const pageRtl = document.documentElement.dir === 'rtl';
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (e.key === 'ArrowRight') move(pageRtl ? 'prev' : 'next', pageRtl ? -1 : 1);
      else if (e.key === 'ArrowLeft') move(pageRtl ? 'next' : 'prev', pageRtl ? 1 : -1);
      else if (flipped) {
        const r = RATINGS.find((x) => x.key === e.key);
        if (r) rate(r.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [move, rate, flipped, finished]);

  const onDown = (e: React.PointerEvent) => {
    pointer.current = { x: e.clientX, moved: false };
  };
  const onMove = (e: React.PointerEvent) => {
    if (!pointer.current) return;
    const dx = e.clientX - pointer.current.x;
    if (Math.abs(dx) > 6) pointer.current.moved = true;
    if (pointer.current.moved) setDrag(dx);
  };
  const onUp = () => {
    const p = pointer.current;
    pointer.current = null;
    if (!p) return;
    if (!p.moved) {
      setFlipped((f) => !f);
      return;
    }
    const forward = rtl ? drag > 0 : drag < 0;
    if (Math.abs(drag) > 90) move(forward ? 'next' : 'prev', forward ? 1 : -1);
    else setDrag(0);
  };

  const counts = Object.values(results).reduce((c, r) => ({ ...c, [r]: (c[r] ?? 0) + 1 }), {} as Partial<Record<Rating, number>>);
  const knew = (counts.good ?? 0) + (counts.easy ?? 0);
  const missed = missedCards(cards ?? [], results);
  const card = cards?.[at];
  const left = total - at - 1;

  return (
    <div className="panel-body fc-body">
      <div className="quiz-top">
        <button type="button" className="icon-btn" onClick={onBack} aria-label={t('Back to sets')} title={t('Back to sets')}>
          <IconX size={16} />
        </button>
        <b className="fc-title" dir="auto">
          {set.title}
        </b>
        <button type="button" className="icon-btn" onClick={onBrowse} aria-label={t('Edit cards')} title={t('Edit cards')}>
          <IconPen size={15} />
        </button>
      </div>
      <ErrorNote error={error} />
      {!cards ? (
        !error && <Skeleton shape="card" />
      ) : !card ? (
        <div className="empty study-empty">
          <p>{t('This set has no cards yet.')}</p>
          <button type="button" className="btn" onClick={onBrowse}>
            <IconPlus size={16} />
            {t('Add a card')}
          </button>
        </div>
      ) : finished ? (
        <div className="fc-done">
          <div className="fc-confetti" aria-hidden="true">
            {Array.from({ length: 18 }, (_, i) => (
              <i key={i} style={{ '--i': i } as React.CSSProperties} />
            ))}
          </div>
          <div className="fc-ring" style={{ '--p': `${total ? (knew / total) * 100 : 0}%` } as React.CSSProperties}>
            <span>
              <b>{total ? Math.round((knew / total) * 100) : 0}%</b>
              <small>{t('known')}</small>
            </span>
          </div>
          <h3>{t('Set done!')}</h3>
          <p>{t('You knew {n} of {total} cards.', { n: knew, total })}</p>
          <div className="fc-tally">
            {RATINGS.map((r) => (
              <span key={r.id} className={`fc-chip ${r.id}`}>
                {t(r.label)} <b>{counts[r.id] ?? 0}</b>
              </span>
            ))}
          </div>
          <div className="fc-done-actions">
            {missed.length > 0 && (
              <button type="button" className="btn primary" onClick={() => restart(missed)}>
                <IconRefresh size={15} />
                {t('Practice the {n} you missed', { n: missed.length })}
              </button>
            )}
            <button type="button" className={`btn${missed.length ? '' : ' primary'}`} onClick={() => restart()}>
              {t('Study the whole set again')}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="fc-segs" aria-hidden="true">
            {cards.map((c, i) => (
              <i key={c.id} className={`${results[c.id] ?? ''}${i === at ? ' now' : ''}`} />
            ))}
          </div>
          <div
            className="fc-stack"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={() => {
              pointer.current = null;
              setDrag(0);
            }}
          >
            {left > 0 && <span className="fc-under one" aria-hidden="true" />}
            {left > 1 && <span className="fc-under two" aria-hidden="true" />}
            <div
              key={card.id}
              className={`fc-mover enter-${entering}${leaving ? ` out-${leaving}${rtl ? ' rtl' : ''}` : ''}${drag ? ' dragging' : ''}`}
              style={drag ? { transform: `translateX(${drag}px) rotate(${drag / 18}deg)` } : undefined}
            >
              <button
                type="button"
                dir={set.dir}
                className={`fc-flip${flipped ? ' flipped' : ''}`}
                onClick={(e) => {
                  if (e.detail === 0) setFlipped((f) => !f);
                }}
                aria-label={flipped ? t('Show the question') : t('Show the answer')}
              >
                <span className="fc-face fc-face-front">
                  <small>{t('Question')}</small>
                  <span className="fc-num">
                    {at + 1} / {total}
                  </span>
                  <span className="fc-front">{card.front}</span>
                  <em>{t('Tap to flip')}</em>
                </span>
                <span className="fc-face fc-face-back">
                  <small>{t('Answer')}</small>
                  <span className="fc-num">
                    {at + 1} / {total}
                  </span>
                  <span className="fc-back">{card.back}</span>
                </span>
              </button>
            </div>
          </div>
          {flipped ? (
            <div className="fc-rates" role="group" aria-label={t('How well did you know it?')}>
              {RATINGS.map((r, i) => (
                <button
                  key={r.id}
                  type="button"
                  className={`fc-rate ${r.id}`}
                  style={{ animationDelay: `${i * 45}ms` }}
                  onClick={() => rate(r.id)}
                >
                  <b>{t(r.label)}</b>
                  <small>{comesBack(card.next[r.id])}</small>
                </button>
              ))}
            </div>
          ) : (
            <div className="fc-nav">
              <button
                type="button"
                className="icon-btn"
                onClick={() => move('prev', -1)}
                aria-label={t('Previous card')}
                title={t('Previous card')}
              >
                <IconChevronLeft size={18} className="flip-rtl" />
              </button>
              <button type="button" className="btn primary fc-show" onClick={() => setFlipped(true)}>
                {t('Show the answer')}
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => move('next', 1)}
                aria-label={t('Next card')}
                title={t('Next card')}
              >
                <IconChevronRight size={18} className="flip-rtl" />
              </button>
            </div>
          )}
          {flipped && card.src && (
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <SourceLink src={card.src} onSeek={onSeek} onJumpPage={onJumpPage} />
            </div>
          )}
          <div className="fc-foot">
            <span>
              {knew > 0 || counts.again || counts.hard ? (
                <>
                  <b className="ok">{knew}</b> {t('known')} · <b className="bad">{(counts.again ?? 0) + (counts.hard ?? 0)}</b>{' '}
                  {t('to practise')}
                </>
              ) : (
                t('Flip, then rate each card')
              )}
            </span>
            <button type="button" className="btn sm" onClick={shuffle}>
              <IconRefresh size={14} />
              {t('Shuffle')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function Browse({
  setId,
  onBack,
  onStudy,
  onSeek,
  onJumpPage,
}: {
  setId: string;
  onBack: () => void;
  onStudy: (s: FlashSet) => void;
  onSeek?: (s: number) => void;
  onJumpPage?: (p: number) => void;
}) {
  const [set, setSet] = useState<FlashSet | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState({ front: '', back: '' });
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    getFlashSet(setId).then(setSet).catch(setError);
  }, [setId]);

  const save = async (card: Flashcard) => {
    try {
      const next = await updateCard(card, { front: draft.front.trim(), back: draft.back.trim() });
      setSet((s) => s && { ...s, cards: s.cards.map((c) => (c.id === card.id ? next : c)) });
      setEditing(null);
    } catch (e) {
      setError(e);
    }
  };
  const create = async () => {
    if (!set || !draft.front.trim() || !draft.back.trim()) return;
    try {
      const card = await addCard(set.id, draft.front.trim(), draft.back.trim());
      setSet((s) => s && { ...s, cards: [...s.cards, card], cardCount: s.cardCount + 1 });
      setDraft({ front: '', back: '' });
      setAdding(false);
    } catch (e) {
      setError(e);
    }
  };
  const remove = async (card: Flashcard) => {
    try {
      await deleteCard(card);
      setSet((s) => s && { ...s, cards: s.cards.filter((c) => c.id !== card.id), cardCount: s.cardCount - 1 });
    } catch (e) {
      setError(e);
    }
  };

  const editor = (onSave: () => void, onCancel: () => void) => (
    <div className="fc-edit">
      <textarea
        className="textarea"
        rows={2}
        maxLength={500}
        value={draft.front}
        placeholder={t('Front: a question or term')}
        aria-label={t('Front')}
        onChange={(e) => setDraft({ ...draft, front: e.target.value })}
      />
      <textarea
        className="textarea"
        rows={3}
        maxLength={1000}
        value={draft.back}
        placeholder={t('Back: the answer')}
        aria-label={t('Back')}
        onChange={(e) => setDraft({ ...draft, back: e.target.value })}
      />
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button type="button" className="btn sm" onClick={onCancel}>
          {t('Cancel')}
        </button>
        <button type="button" className="btn primary sm" disabled={!draft.front.trim() || !draft.back.trim()} onClick={onSave}>
          {t('Save')}
        </button>
      </div>
    </div>
  );

  return (
    <div className="panel-body" dir={set?.dir}>
      <div className="quiz-top">
        <button type="button" className="icon-btn" onClick={onBack} aria-label={t('Back to sets')} title={t('Back to sets')}>
          <IconX size={16} />
        </button>
        <b className="fc-title">{set?.title}</b>
        {set && (
          <button type="button" className="btn primary sm" onClick={() => onStudy(set)}>
            {t('Study')}
          </button>
        )}
      </div>
      <ErrorNote error={error} />
      {!set ? (
        !error && <Skeleton shape="rows" count={5} />
      ) : (
        <>
          <div className="study-list">
            {set.cards.map((c) =>
              editing === c.id ? (
                <div key={c.id}>{editor(() => void save(c), () => setEditing(null))}</div>
              ) : (
                <div key={c.id} className="fc-row">
                  <div className="fc-row-text">
                    <b>{c.front}</b>
                    <span>{c.back}</span>
                    <SourceLink src={c.src} onSeek={onSeek} onJumpPage={onJumpPage} />
                  </div>
                  <button
                    type="button"
                    className="icon-btn sm"
                    aria-label={t('Edit')}
                    title={t('Edit')}
                    onClick={() => {
                      setEditing(c.id);
                      setDraft({ front: c.front, back: c.back });
                      setAdding(false);
                    }}
                  >
                    <IconPen size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn sm"
                    aria-label={t('Delete')}
                    title={t('Delete')}
                    onClick={() => void remove(c)}
                  >
                    <IconTrash size={14} />
                  </button>
                </div>
              ),
            )}
          </div>
          {adding ? (
            editor(() => void create(), () => setAdding(false))
          ) : (
            <button
              type="button"
              className="btn"
              onClick={() => {
                setAdding(true);
                setEditing(null);
                setDraft({ front: '', back: '' });
              }}
            >
              <IconPlus size={16} />
              {t('Add a card')}
            </button>
          )}
        </>
      )}
    </div>
  );
}
