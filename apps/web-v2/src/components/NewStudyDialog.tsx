import { useEffect, useRef, useState, type FormEvent } from 'react';
import { formatDate, t } from '../i18n';
import {
  listLibrary, loadTranscript, savePdf, stopJob, streamFlashcards, streamQuiz, youtubeId,
  type Difficulty, type FlashSet, type LibraryItem, type Quiz, type SourceType,
} from '../lib/api';
import { extractWebPdf } from '../lib/pdf-extract';
import { saveWebPdf } from '../lib/pdf-store';
import { SourceBadge } from '../pages/HomePage';
import { CostNote } from './Credits';
import { GenProgress, serverStage } from './GenProgress';
import { IconArrowRight, IconCards, IconCheck, IconQuiz, IconSearch, IconUpload } from './icons';
import { DIFFICULTIES } from './QuizTab';
import { ErrorNote, Modal, Skeleton } from './ui';

export type StudyKind = 'flashcards' | 'quiz';
/** What the set or quiz is made from: an item already in the library, or one just added. */
type Source = { id: string; title: string; type: SourceType; chars?: number };
type Filter = SourceType | 'all';

const FILTERS: { id: Filter; label: () => string }[] = [
  { id: 'all', label: () => t('All') }, { id: 'youtube', label: () => 'YouTube' }, { id: 'pdf', label: () => 'PDF' }, { id: 'webpage', label: () => t('Web') },
];

/**
 * Makes flashcards or a quiz from anything: pick an item from the library, or paste a YouTube
 * link or drop a PDF (it is added to the library first), then choose the options and make it.
 */
export function NewStudyDialog({ kind, made, onDone, onClose }: {
  kind: StudyKind;
  /** How many sets or quizzes each library item already has, to say so next to it. */
  made: Map<string, number>;
  onDone: (result: FlashSet | Quiz) => void;
  onClose: () => void;
}) {
  const [source, setSource] = useState<Source | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [making, setMaking] = useState<{ stage: string; made: number; total: number } | null>(null);
  const [cards, setCards] = useState<10 | 20 | 30>(20);
  const [questions, setQuestions] = useState<5 | 10 | 15>(10);
  const [difficulty, setDifficulty] = useState<Difficulty>('medium');
  const [wishes, setWishes] = useState('');
  const abort = useRef<AbortController | null>(null);
  const jobId = useRef<string | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const title = kind === 'flashcards' ? t('New flashcards') : t('New quiz');

  const make = async () => {
    if (!source) return;
    setError(null);
    const controller = new AbortController();
    abort.current = controller;
    const total = kind === 'flashcards' ? cards : questions;
    setMaking({ stage: t('Starting…'), made: 0, total });
    const common = {
      onJob: (id: string, n: number | null) => { jobId.current = id; if (n) setMaking((m) => m && { ...m, total: n }); },
      onStage: (m: string) => setMaking((v) => v && { ...v, stage: serverStage(m) }),
      onReset: () => setMaking((v) => v && { ...v, made: 0 }),
    };
    try {
      const result = kind === 'flashcards'
        ? await streamFlashcards({ contentId: source.id, count: cards, instructions: wishes }, { ...common, onCard: (i) => setMaking((v) => v && { ...v, made: i + 1 }) }, controller.signal)
        : await streamQuiz({ contentId: source.id, count: questions, difficulty, instructions: wishes }, { ...common, onQuestion: (i) => setMaking((v) => v && { ...v, made: i + 1 }) }, controller.signal);
      jobId.current = null;
      onDone(result);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e);
      setMaking(null);
    }
  };

  const cancel = () => {
    abort.current?.abort();
    if (jobId.current) void stopJob(jobId.current);
    jobId.current = null;
    setMaking(null);
  };

  return (
    <Modal title={title} onClose={making ? () => undefined : onClose}>
      <div className="new-study">
        {making ? (
          <>
            <p className="ns-step">{source?.title}</p>
            <GenProgress stage={making.stage} made={making.made} total={making.total}
              label={(d, n) => (kind === 'flashcards' ? t('{done} of {total} cards', { done: d, total: n }) : t('{done} of {total} questions', { done: d, total: n }))} />
            <p className="ns-hint">{t('You can close this page. It keeps going and is saved.')}</p>
            <div className="ns-actions"><button type="button" className="btn" onClick={cancel}>{t('Cancel')}</button></div>
          </>
        ) : !source ? (
          <PickSource made={made} kind={kind} onPick={(s) => { setError(null); setSource(s); }} />
        ) : (
          <>
            <p className="ns-step">{t('Step 2 of 2')} · <span dir="auto">{source.title}</span></p>
            <ErrorNote error={error} />
            {kind === 'flashcards' ? (
              <Choice label={t('How many cards')} value={cards} options={[10, 20, 30] as const} onChange={setCards} />
            ) : (
              <>
                <Choice label={t('How many questions')} value={questions} options={[5, 10, 15] as const} onChange={setQuestions} />
                <div className="ns-field">
                  <span>{t('Difficulty')}</span>
                  <div className="seg" role="group" aria-label={t('Difficulty')}>
                    {DIFFICULTIES.map((d) => <button key={d.id} type="button" aria-pressed={difficulty === d.id} onClick={() => setDifficulty(d.id)}>{d.label()}</button>)}
                  </div>
                </div>
              </>
            )}
            <label className="ns-field">
              <span>{t('Focus on (optional)')}</span>
              <textarea className="textarea" rows={2} maxLength={600} value={wishes} onChange={(e) => setWishes(e.target.value)}
                placeholder={kind === 'flashcards' ? t('Only the definitions and dates') : t('The formulas, in exam style')} />
            </label>
            <CostNote action={kind} chars={source.chars} />
            <div className="ns-actions">
              <button type="button" className="btn" onClick={() => setSource(null)}>{t('Back')}</button>
              <button type="button" className="btn primary" onClick={() => void make()}>
                {kind === 'flashcards' ? <IconCards size={16} /> : <IconQuiz size={16} />}
                {kind === 'flashcards' ? t('Make flashcards') : t('Make quiz')}
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

function Choice<N extends number>({ label, value, options, onChange }: { label: string; value: N; options: readonly N[]; onChange: (n: N) => void }) {
  return (
    <div className="ns-field">
      <span>{label}</span>
      <div className="seg" role="group" aria-label={label}>
        {options.map((n) => <button key={n} type="button" aria-pressed={value === n} onClick={() => onChange(n)}>{n}</button>)}
      </div>
    </div>
  );
}

/** Step 1: a new YouTube link or PDF on top, the library below (newest first). */
function PickSource({ made, kind, onPick }: { made: Map<string, number>; kind: StudyKind; onPick: (s: Source) => void }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [link, setLink] = useState('');
  const [adding, setAdding] = useState('');
  const [error, setError] = useState<unknown>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      listLibrary({ sourceType: filter, q: query, limit: 6 })
        .then((r) => { if (live) { setItems(r.items); setTotal(r.total); } })
        .catch((e) => { if (live) setError(e); });
    }, query ? 250 : 0);
    return () => { live = false; window.clearTimeout(timer); };
  }, [filter, query]);

  const addLink = async (e: FormEvent) => {
    e.preventDefault();
    const id = youtubeId(link);
    if (!id) { setError(new Error(link.trim() ? t('That doesn’t look like a YouTube link.') : t('Paste a YouTube link first.'))); return; }
    setError(null);
    setAdding(t('Getting the transcript…'));
    try {
      const tx = await loadTranscript(id);
      if (!tx.segments.length) throw new Error(t('This video has no transcript.'));
      onPick({ id: tx.contentId, title: tx.title, type: 'youtube', chars: tx.segments.reduce((n, s) => n + s.text.length + 1, 0) });
    } catch (cause) {
      setError(cause);
      setAdding('');
    }
  };

  const addPdf = async (file: File) => {
    setError(null);
    setAdding(t('Reading the PDF…'));
    try {
      const saved = await saveWebPdf(file);
      const pdf = await extractWebPdf(saved.bytes, (d, n) => setAdding(t('Reading page {done} of {total}…', { done: d, total: n })));
      const title = pdf.title || file.name.replace(/\.pdf$/i, '');
      const item = await savePdf({ fileName: file.name, title, fileSha256: saved.id, pages: pdf.pages, outline: pdf.outline });
      onPick({ id: item.id, title: item.title || title, type: 'pdf', chars: pdf.pages.reduce((n, p) => n + p.length, 0) });
    } catch (cause) {
      setError(cause);
      setAdding('');
    }
  };

  const already = (n: number) => kind === 'flashcards'
    ? (n === 1 ? t('1 set already') : t('{n} sets already', { n }))
    : (n === 1 ? t('1 quiz already') : t('{n} quizzes already', { n }));

  return (
    <>
      <p className="ns-step">{t('Step 1 of 2')} · {t('Choose what to study')}</p>
      <form className="ns-add" onSubmit={(e) => void addLink(e)}>
        <input className="input" type="text" inputMode="url" autoComplete="off" value={link} disabled={Boolean(adding)}
          onChange={(e) => { setLink(e.target.value); setError(null); }} placeholder={t('Paste a YouTube link')} aria-label={t('YouTube link')} />
        {link.trim() ? (
          <button type="submit" className="btn primary" disabled={Boolean(adding)} aria-label={t('Add this video')}><IconArrowRight size={16} /></button>
        ) : (
          <button type="button" className="btn" disabled={Boolean(adding)} onClick={() => fileRef.current?.click()}><IconUpload size={15} />PDF</button>
        )}
        <input ref={fileRef} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void addPdf(f); }} />
      </form>
      {adding && <p className="ns-adding"><span className="spinner" />{adding}</p>}
      <ErrorNote error={error} />

      <div className="ns-lib-head">
        <span>{t('From your library')}</span>
        <div className="ns-filters" role="group" aria-label={t('Source type')}>
          {FILTERS.map((f) => <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label()}</button>)}
        </div>
      </div>
      <label className="ns-search">
        <IconSearch size={15} />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={total > 6 ? t('Search all {n} items', { n: total }) : t('Search your library')} aria-label={t('Search your library')} />
      </label>
      <div className="ns-list">
        {!items ? <Skeleton shape="rows" count={3} /> : items.length === 0 ? (
          <p className="ns-hint">{query ? t('Nothing matches that search.') : t('Nothing here yet. Paste a link or add a PDF above.')}</p>
        ) : items.map((it) => {
          const n = made.get(it.id) ?? 0;
          return (
            <button key={it.id} type="button" className="ns-item" disabled={Boolean(adding)} onClick={() => onPick({ id: it.id, title: it.title, type: it.source_type })}>
              <SourceBadge type={it.source_type} />
              <span className="ns-item-text">
                <b dir="auto">{it.title}</b>
                <small>{formatDate(it.updated_at)}{n > 0 ? ` · ${already(n)}` : ''}</small>
              </span>
              {n > 0 ? <IconCheck size={15} className="ns-made" /> : <IconArrowRight size={15} className="ns-go" />}
            </button>
          );
        })}
      </div>
    </>
  );
}
