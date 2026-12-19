import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatDate, formatNumber, t } from '../i18n';
import { deleteFlashSet, listFlashSets, reviewQueue, type FlashSet, type Flashcard, type SourceType } from '../lib/api';
import { useRouter } from '../lib/router';
import { Browse, Deck } from '../components/FlashcardsTab';
import { IconCards, IconExternal, IconPen, IconPlus, IconTrash } from '../components/icons';
import { CardsExample } from '../components/StudyExample';
import { NewStudyDialog } from '../components/NewStudyDialog';
import { ErrorNote, Skeleton } from '../components/ui';
import { SourceBadge } from './HomePage';

type Filter = 'all' | 'due' | SourceType;
type View =
  | { kind: 'list' }
  | { kind: 'review'; cards: Flashcard[] }
  | { kind: 'study'; set: FlashSet }
  | { kind: 'browse'; set: FlashSet };

const FILTERS: { id: Filter; label: () => string }[] = [
  { id: 'all', label: () => t('All') }, { id: 'due', label: () => t('Due') },
  { id: 'youtube', label: () => 'YouTube' }, { id: 'pdf', label: () => 'PDF' }, { id: 'webpage', label: () => t('Web') },
];

/** Where an item's own page is, with a study tab open; web pages open at their address. */
export function sourcePath(type: SourceType, sourceId: string, tab: 'cards' | 'quiz'): string | null {
  if (type === 'youtube') return `/youtube/${encodeURIComponent(sourceId)}?tab=${tab}`;
  if (type === 'pdf') return `/pdf/${encodeURIComponent(sourceId)}?tab=${tab}`;
  return null;
}

/** Sets with cards due first, then sets with new cards, then the rest; newest first inside each. */
const rank = (s: FlashSet) => (s.dueCount > s.newCount ? 0 : s.newCount > 0 || s.dueCount > 0 ? 1 : 2);

/** Every flashcard set, from every video and PDF, and one review of all the cards due today. */
export function FlashcardsPage() {
  const { search, navigate } = useRouter();
  const [sets, setSets] = useState<FlashSet[] | null>(null);
  const [queue, setQueue] = useState<{ items: Flashcard[]; dueCount: number } | null>(null);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [filter, setFilter] = useState<Filter>('all');
  const [error, setError] = useState<unknown>(null);
  const [creating, setCreating] = useState(search.get('new') === '1');

  const reload = useCallback(() => {
    listFlashSets().then(setSets).catch(setError);
    reviewQueue().then(setQueue).catch(() => setQueue({ items: [], dueCount: 0 }));
  }, []);
  useEffect(reload, [reload]);

  const totals = useMemo(() => (sets ?? []).reduce(
    (n, s) => ({ cards: n.cards + s.cardCount, fresh: n.fresh + s.newCount, due: n.due + Math.max(0, s.dueCount - s.newCount) }),
    { cards: 0, fresh: 0, due: 0 },
  ), [sets]);
  const made = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of sets ?? []) m.set(s.contentId, (m.get(s.contentId) ?? 0) + 1);
    return m;
  }, [sets]);
  const shown = useMemo(() => [...(sets ?? [])]
    .filter((s) => filter === 'all' || (filter === 'due' ? s.dueCount > s.newCount : s.sourceType === filter))
    .sort((a, b) => rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt)), [sets, filter]);

  const back = () => { setView({ kind: 'list' }); reload(); };
  const closeNew = () => { setCreating(false); if (search.get('new')) navigate('/flashcards', { replace: true }); };
  const remove = async (set: FlashSet) => {
    if (!window.confirm(t('Delete “{title}”? This can’t be undone.', { title: set.title }))) return;
    try {
      await deleteFlashSet(set.id);
      reload();
    } catch (e) { setError(e); }
  };

  if (view.kind !== 'list') {
    const reviewSet: FlashSet = {
      id: 'review', contentId: '', title: t('Today’s review'), dir: document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr',
      cardCount: view.kind === 'review' ? view.cards.length : 0, dueCount: 0, newCount: 0, cards: [], sourceTitle: '', sourceType: 'youtube', sourceId: '', updatedAt: '',
    };
    return (
      <main className="main glow-tr">
        <div className="page study-page study-session">
          {view.kind === 'review' && <Deck set={reviewSet} queue={view.cards} onBack={back} />}
          {view.kind === 'study' && <Deck set={view.set} onBack={back} onBrowse={() => setView({ kind: 'browse', set: view.set })} />}
          {view.kind === 'browse' && <Browse setId={view.set.id} onBack={back} onStudy={(set) => setView({ kind: 'study', set })} />}
        </div>
      </main>
    );
  }

  const due = queue?.dueCount ?? 0;
  return (
    <main className="main glow-tr">
      <div className="page study-page">
        <header className="sp-head">
          <h1 className="page-title">{t('Flashcards')}<span className="dot">.</span></h1>
          <button type="button" className="btn primary" onClick={() => setCreating(true)}><IconPlus size={16} />{t('New set')}</button>
        </header>
        <ErrorNote error={error} />

        {!sets || !queue ? <Skeleton shape="rows" count={4} /> : sets.length === 0 ? (
          <div className="st-first">
            <div className="st-first-text">
              <span className="study-icon"><IconCards size={26} /></span>
              <h2>{t('Remember it for good')}</h2>
              <p>{t('Make flashcards from any video or PDF. Noetix brings each card back right before you’d forget it.')}</p>
              <button type="button" className="btn primary lg" onClick={() => setCreating(true)}><IconPlus size={16} />{t('Make your first set')}</button>
            </div>
            <CardsExample />
          </div>
        ) : (
          <>
            <div className={`sp-hero${due ? '' : ' done'}`}>
              <div>
                <b>{due ? (due === 1 ? t('1 card to review today') : t('{n} cards to review today', { n: formatNumber(due) })) : t('You’re all caught up')}</b>
                <small>{due ? t('From all your sets, the ones you’re about to forget first.') : t('New cards come back here when they’re due.')}</small>
              </div>
              {due > 0 && <button type="button" className="btn primary lg" onClick={() => setView({ kind: 'review', cards: queue.items })}>{t('Start review')}</button>}
            </div>

            <div className="sp-stats">
              <div><b>{formatNumber(totals.due)}</b><span>{t('Due today')}</span></div>
              <div><b>{formatNumber(totals.fresh)}</b><span>{t('New cards')}</span></div>
              <div><b>{formatNumber(totals.cards)}</b><span>{t('Total cards')}</span></div>
            </div>

            <div className="sp-filters" role="group" aria-label={t('Show')}>
              {FILTERS.map((f) => <button key={f.id} type="button" className={`chip sm${filter === f.id ? ' on' : ''}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label()}</button>)}
            </div>

            <div className="sp-list">
              {shown.length === 0 && <p className="muted">{t('Nothing here for this filter.')}</p>}
              {shown.map((s) => {
                const fresh = s.newCount;
                const dueOnly = Math.max(0, s.dueCount - s.newCount);
                const link = sourcePath(s.sourceType, s.sourceId, 'cards');
                return (
                  <div key={s.id} className="sp-row">
                    <SourceBadge type={s.sourceType} />
                    <button type="button" className="sp-row-main" onClick={() => setView({ kind: 'study', set: s })}>
                      <b dir="auto">{s.title}</b>
                      <small><span dir="auto">{s.sourceTitle}</span> · {t('{n} cards', { n: s.cardCount })} · {formatDate(s.updatedAt)}</small>
                    </button>
                    {dueOnly > 0 ? <span className="sp-pill due">{t('{n} due', { n: dueOnly })}</span>
                      : fresh > 0 ? <span className="sp-pill">{t('{n} new', { n: fresh })}</span>
                      : <span className="sp-pill ok">{t('All caught up')}</span>}
                    <div className="sp-row-tools">
                      {link && <button type="button" className="icon-btn" aria-label={t('Open the source')} title={t('Open the source')} onClick={() => navigate(link)}><IconExternal size={15} /></button>}
                      <button type="button" className="icon-btn" aria-label={t('Edit cards')} title={t('Edit cards')} onClick={() => setView({ kind: 'browse', set: s })}><IconPen size={15} /></button>
                      <button type="button" className="icon-btn" aria-label={t('Delete')} title={t('Delete')} onClick={() => void remove(s)}><IconTrash size={15} /></button>
                    </div>
                    <button type="button" className={`btn sm${dueOnly > 0 ? ' primary' : ''}`} onClick={() => setView({ kind: 'study', set: s })}>{dueOnly > 0 ? t('Review') : t('Study')}</button>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
      {creating && (
        <NewStudyDialog kind="flashcards" made={made}
          onClose={closeNew}
          onDone={(result) => { closeNew(); reload(); setView({ kind: 'study', set: result as FlashSet }); }} />
      )}
    </main>
  );
}
