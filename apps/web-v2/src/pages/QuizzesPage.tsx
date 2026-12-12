import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatDate, formatNumber, t } from '../i18n';
import { deleteQuiz, getQuiz, listQuizzes, submitAttempt, type Difficulty, type Quiz, type QuizAttempt } from '../lib/api';
import { useRouter } from '../lib/router';
import { IconExternal, IconPlus, IconQuiz, IconRefresh, IconTrash } from '../components/icons';
import { QuizExample } from '../components/StudyExample';
import { NewStudyDialog } from '../components/NewStudyDialog';
import { DIFFICULTIES, QuizResult, TakeQuiz } from '../components/QuizTab';
import { ErrorNote, Skeleton } from '../components/ui';
import { sourcePath } from './FlashcardsPage';
import { SourceBadge } from './HomePage';

/** Under this share right, a quiz is worth taking again. */
const RETRY_BELOW = 0.7;

type Filter = 'all' | 'untaken' | 'retry' | Difficulty;
type View =
  | { kind: 'list' }
  | { kind: 'take'; quiz: Quiz; index: number; choices: (number | null)[] }
  | { kind: 'result'; quiz: Quiz; attempt: QuizAttempt };

const share = (q: Quiz) => (q.bestScore === null || !q.questionCount ? null : q.bestScore / q.questionCount);

/** Every quiz, from every video and PDF: the best score of each, and the ones worth another try. */
export function QuizzesPage() {
  const { search, navigate } = useRouter();
  const [quizzes, setQuizzes] = useState<Quiz[] | null>(null);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [filter, setFilter] = useState<Filter>('all');
  const [error, setError] = useState<unknown>(null);
  const [creating, setCreating] = useState(search.get('new') === '1');

  const reload = useCallback(() => { listQuizzes().then(setQuizzes).catch(setError); }, []);
  useEffect(reload, [reload]);

  const taken = useMemo(() => (quizzes ?? []).filter((q) => share(q) !== null), [quizzes]);
  const average = taken.length ? Math.round((taken.reduce((n, q) => n + share(q)!, 0) / taken.length) * 100) : null;
  const attempts = (quizzes ?? []).reduce((n, q) => n + q.attemptsCount, 0);
  const retry = taken.filter((q) => share(q)! < RETRY_BELOW);
  const made = useMemo(() => {
    const m = new Map<string, number>();
    for (const q of quizzes ?? []) m.set(q.contentId, (m.get(q.contentId) ?? 0) + 1);
    return m;
  }, [quizzes]);
  const shown = (quizzes ?? []).filter((q) => {
    const s = share(q);
    if (filter === 'untaken') return s === null;
    if (filter === 'retry') return s !== null && s < RETRY_BELOW;
    if (filter === 'all') return true;
    return q.difficulty === filter;
  });

  const FILTERS: { id: Filter; label: string }[] = [
    { id: 'all', label: t('All') }, { id: 'untaken', label: t('Not taken') }, { id: 'retry', label: t('Under {n}%', { n: RETRY_BELOW * 100 }) },
    ...DIFFICULTIES.map((d) => ({ id: d.id as Filter, label: d.label() })),
  ];

  const start = async (summary: Quiz) => {
    setError(null);
    try {
      const quiz = summary.questions.length ? summary : await getQuiz(summary.id);
      setView({ kind: 'take', quiz, index: 0, choices: quiz.questions.map(() => null) });
    } catch (e) { setError(e); }
  };
  const finish = async (quiz: Quiz, choices: (number | null)[]) => {
    try {
      const attempt = await submitAttempt(quiz.id, quiz.questions.map((q, i) => ({ questionId: q.id, choice: choices[i] ?? null })));
      setView({ kind: 'result', quiz, attempt });
    } catch (e) { setError(e); }
  };
  const remove = async (quiz: Quiz) => {
    if (!window.confirm(t('Delete “{title}”? This can’t be undone.', { title: quiz.title }))) return;
    try {
      await deleteQuiz(quiz.id);
      setQuizzes((list) => (list ?? []).filter((q) => q.id !== quiz.id));
    } catch (e) { setError(e); }
  };
  const back = () => { setView({ kind: 'list' }); reload(); };
  const closeNew = () => { setCreating(false); if (search.get('new')) navigate('/quizzes', { replace: true }); };

  if (view.kind === 'take') {
    return (
      <main className="main glow-tr">
        <div className="page study-page study-session">
          <TakeQuiz
            quiz={view.quiz} index={view.index} choices={view.choices} error={error}
            onChoose={(choice) => setView({ ...view, choices: view.choices.map((c, i) => (i === view.index ? choice : c)) })}
            onNext={() => (view.index + 1 < view.quiz.questions.length ? setView({ ...view, index: view.index + 1 }) : void finish(view.quiz, view.choices))}
            onQuit={back}
          />
        </div>
      </main>
    );
  }
  if (view.kind === 'result') {
    return (
      <main className="main glow-tr">
        <div className="page study-page study-session">
          <QuizResult quiz={view.quiz} attempt={view.attempt} onBack={back}
            onRetry={() => setView({ kind: 'take', quiz: view.quiz, index: 0, choices: view.quiz.questions.map(() => null) })} />
        </div>
      </main>
    );
  }

  return (
    <main className="main glow-tr">
      <div className="page study-page">
        <header className="sp-head">
          <h1 className="page-title">{t('Quizzes')}<span className="dot">.</span></h1>
          <button type="button" className="btn primary" onClick={() => setCreating(true)}><IconPlus size={16} />{t('New quiz')}</button>
        </header>
        <ErrorNote error={error} />

        {!quizzes ? <Skeleton shape="rows" count={4} /> : quizzes.length === 0 ? (
          <div className="st-first">
            <div className="st-first-text">
              <span className="study-icon"><IconQuiz size={26} /></span>
              <h2>{t('Test yourself')}</h2>
              <p>{t('Make a quiz from any video or PDF. Noetix checks your answers and shows you what to review.')}</p>
              <button type="button" className="btn primary lg" onClick={() => setCreating(true)}><IconPlus size={16} />{t('Make your first quiz')}</button>
            </div>
            <QuizExample />
          </div>
        ) : (
          <>
            <div className="sp-stats">
              <div><b>{formatNumber(quizzes.length)}</b><span>{t('Quizzes')}</span></div>
              <div><b>{average === null ? '–' : `${average}%`}</b><span>{t('Average best score')}</span></div>
              <div><b>{formatNumber(attempts)}</b><span>{t('Attempts')}</span></div>
            </div>

            {retry.length > 0 && filter !== 'retry' && (
              <button type="button" className="sp-retry" onClick={() => setFilter('retry')}>
                <IconRefresh size={17} />
                <span><b>{t('Worth another try:')}</b> {retry.length === 1 ? t('1 quiz under {n}%', { n: RETRY_BELOW * 100 }) : t('{count} quizzes under {n}%', { count: retry.length, n: RETRY_BELOW * 100 })}</span>
                <u>{t('Show')}</u>
              </button>
            )}

            <div className="sp-filters" role="group" aria-label={t('Show')}>
              {FILTERS.map((f) => <button key={f.id} type="button" className={`chip sm${filter === f.id ? ' on' : ''}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>)}
            </div>

            <div className="sp-list">
              {shown.length === 0 && <p className="muted">{t('Nothing here for this filter.')}</p>}
              {shown.map((q) => {
                const s = share(q);
                const link = sourcePath(q.sourceType, q.sourceId, 'quiz');
                return (
                  <div key={q.id} className="sp-row">
                    <SourceBadge type={q.sourceType} />
                    <button type="button" className="sp-row-main" onClick={() => void start(q)}>
                      <b dir="auto">{q.title}</b>
                      <small><span dir="auto">{q.sourceTitle}</span> · {t('{n} questions', { n: q.questionCount })} · {DIFFICULTIES.find((d) => d.id === q.difficulty)?.label()} · {formatDate(q.updatedAt)}</small>
                    </button>
                    {s === null ? <span className="sp-pill">{t('Not taken yet')}</span> : (
                      <span className={`sp-score ${s >= RETRY_BELOW ? 'ok' : 'low'}`}>
                        <b>{Math.round(s * 100)}%</b>
                        <small>{q.attemptsCount === 1 ? t('best · 1 try') : t('best · {n} tries', { n: q.attemptsCount })}</small>
                      </span>
                    )}
                    <div className="sp-row-tools">
                      {link && <button type="button" className="icon-btn" aria-label={t('Open the source')} title={t('Open the source')} onClick={() => navigate(link)}><IconExternal size={15} /></button>}
                      <button type="button" className="icon-btn" aria-label={t('Delete')} title={t('Delete')} onClick={() => void remove(q)}><IconTrash size={15} /></button>
                    </div>
                    <button type="button" className={`btn sm${s === null ? ' primary' : ''}`} onClick={() => void start(q)}>{s === null ? t('Start') : t('Retake')}</button>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
      {creating && (
        <NewStudyDialog kind="quiz" made={made}
          onClose={closeNew}
          onDone={(result) => { closeNew(); reload(); const quiz = result as Quiz; setView({ kind: 'take', quiz, index: 0, choices: quiz.questions.map(() => null) }); }} />
      )}
    </main>
  );
}
