import { useEffect, useRef, useState } from 'react';
import {
  ApiError,
  deleteQuiz,
  findRunningJob,
  formatSeconds,
  getQuiz,
  listQuizzes,
  stopJob,
  streamQuiz,
  submitAttempt,
  type Difficulty,
  type ItemDetail,
  type Quiz,
  type QuizAttempt,
  type QuizQuestion,
  type SourcePoint,
} from '../../../shared/api/api';
import { GenProgress, serverStage } from '../../../shared/components/GenProgress';
import { formatDate, t } from '../../../shared/i18n';
import { IconArrowRight, IconCheck, IconPlay, IconQuiz, IconTrash, IconX } from '../../../shared/ui/icons';
import { ErrorNote, Modal, Skeleton } from '../../../shared/ui/ui';
import { CostTag } from '../../credits/components/Credits';
import { itemChars } from '../../credits/services/credits.store';

type Count = 5 | 10 | 15;
type View =
  | { kind: 'list' }
  | { kind: 'making'; stage: string; made: number; total: number }
  | { kind: 'take'; quiz: Quiz; index: number; choices: (number | null)[] }
  | { kind: 'result'; quiz: Quiz; attempt: QuizAttempt };

const DIFFICULTIES: { id: Difficulty; label: () => string }[] = [
  { id: 'easy', label: () => t('Easy') },
  { id: 'medium', label: () => t('Medium') },
  { id: 'hard', label: () => t('Hard') },
];

/** Where a question's answer is in the source: a moment to jump to, or a page number. */
export function SourceLink({
  src,
  onSeek,
  onJumpPage,
}: {
  src: SourcePoint;
  onSeek?: (s: number) => void;
  onJumpPage?: (p: number) => void;
}) {
  if (!src) return null;
  if (src.t !== undefined && onSeek) {
    return (
      <button type="button" className="src-link" onClick={() => onSeek(src.t!)}>
        <IconPlay size={12} />
        {formatSeconds(src.t)}
      </button>
    );
  }
  if (src.p !== undefined) {
    return onJumpPage ? (
      <button type="button" className="src-link" onClick={() => onJumpPage(src.p!)}>
        {t('Page {n}', { n: src.p })}
      </button>
    ) : (
      <span className="src-link static">{t('Page {n}', { n: src.p })}</span>
    );
  }
  return null;
}

/** Quizzes made from this video, PDF, or web page: make one, take it, see what to review. */
export function QuizTab({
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
  const [quizzes, setQuizzes] = useState<Quiz[] | null>(null);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [error, setError] = useState<unknown>(null);
  const [count, setCount] = useState<Count>(10);
  const [difficulty, setDifficulty] = useState<Difficulty>('medium');
  const [wishes, setWishes] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Quiz | null>(null);
  const abort = useRef<AbortController | null>(null);
  const jobId = useRef<string | null>(null);

  useEffect(() => {
    if (!item) return;
    setQuizzes(null);
    setView({ kind: 'list' });
    listQuizzes(item.id).then(setQuizzes).catch(setError);
    // A quiz still being made (the panel was closed or reloaded): show its progress again.
    let live = true;
    void findRunningJob(item.id, 'quiz').then((id) => {
      if (id && live) void make(id);
    });
    // Leaving only stops watching: the quiz keeps being made and is saved.
    return () => {
      live = false;
      abort.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item]);

  /** Makes a new quiz, or with `resume` follows one already being made. */
  const make = async (resume?: string) => {
    if (!item) return;
    setError(null);
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    jobId.current = resume ?? null;
    setView({ kind: 'making', stage: resume ? t('Still writing your quiz…') : t('Starting…'), made: 0, total: resume ? 10 : count });
    try {
      const quiz = await streamQuiz(
        { contentId: item.id, count, difficulty, instructions: wishes },
        {
          onJob: (id, total) => {
            jobId.current = id;
            if (total) setView((v) => (v.kind === 'making' ? { ...v, total } : v));
          },
          onStage: (m) => setView((v) => (v.kind === 'making' ? { ...v, stage: serverStage(m) } : v)),
          onQuestion: (i) => setView((v) => (v.kind === 'making' ? { ...v, made: i + 1 } : v)),
          onReset: () => setView((v) => (v.kind === 'making' ? { ...v, made: 0 } : v)),
        },
        controller.signal,
        resume,
      );
      jobId.current = null;
      setQuizzes((list) => [quiz, ...(list ?? []).filter((q) => q.id !== quiz.id)]);
      setWishes('');
      setFormOpen(false);
      setView({ kind: 'take', quiz, index: 0, choices: quiz.questions.map(() => null) });
    } catch (e) {
      if (controller.signal.aborted) return;
      // Followed a job that ended while away: its result, if any, is in the list.
      if (resume && e instanceof ApiError && e.status === 404) listQuizzes(item.id).then(setQuizzes).catch(() => undefined);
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

  const open = async (summary: Quiz) => {
    setError(null);
    try {
      const quiz = summary.questions.length ? summary : await getQuiz(summary.id);
      setView({ kind: 'take', quiz, index: 0, choices: quiz.questions.map(() => null) });
    } catch (e) {
      setError(e);
    }
  };

  const remove = async (quiz: Quiz) => {
    setConfirmDelete(null);
    try {
      await deleteQuiz(quiz.id);
      setQuizzes((list) => (list ?? []).filter((q) => q.id !== quiz.id));
    } catch (e) {
      setError(e);
    }
  };

  const finish = async (quiz: Quiz, choices: (number | null)[]) => {
    try {
      const attempt = await submitAttempt(
        quiz.id,
        quiz.questions.map((q, i) => ({ questionId: q.id, choice: choices[i] ?? null })),
      );
      setQuizzes((list) =>
        (list ?? []).map((q) =>
          q.id === quiz.id
            ? {
                ...q,
                attemptsCount: q.attemptsCount + 1,
                lastScore: attempt.score,
                bestScore: Math.max(q.bestScore ?? 0, attempt.score),
              }
            : q,
        ),
      );
      setView({ kind: 'result', quiz, attempt });
    } catch (e) {
      setError(e);
    }
  };

  if (!item || (quizzes === null && !error)) {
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
          label={(d, n) => t('{done} of {total} questions', { done: d, total: n })}
        />
        <button type="button" className="btn sm" style={{ alignSelf: 'center' }} onClick={cancel}>
          {t('Cancel')}
        </button>
      </div>
    );
  }

  if (view.kind === 'take') {
    return (
      <TakeQuiz
        quiz={view.quiz}
        index={view.index}
        choices={view.choices}
        onSeek={onSeek}
        onJumpPage={onJumpPage}
        onChoose={(choice) => setView({ ...view, choices: view.choices.map((c, i) => (i === view.index ? choice : c)) })}
        onNext={() =>
          view.index + 1 < view.quiz.questions.length
            ? setView({ ...view, index: view.index + 1 })
            : void finish(view.quiz, view.choices)
        }
        onQuit={() => setView({ kind: 'list' })}
        error={error}
      />
    );
  }

  if (view.kind === 'result') {
    return (
      <QuizResult
        quiz={view.quiz}
        attempt={view.attempt}
        onSeek={onSeek}
        onJumpPage={onJumpPage}
        onRetry={() => setView({ kind: 'take', quiz: view.quiz, index: 0, choices: view.quiz.questions.map(() => null) })}
        onBack={() => setView({ kind: 'list' })}
      />
    );
  }

  const form = (
    <div className="study-form">
      <div className="study-form-row">
        <span>{t('Questions')}</span>
        <div className="seg" role="group" aria-label={t('Questions')}>
          {([5, 10, 15] as Count[]).map((n) => (
            <button key={n} type="button" aria-pressed={count === n} onClick={() => setCount(n)}>
              {n}
            </button>
          ))}
        </div>
      </div>
      <div className="study-form-row">
        <span>{t('Difficulty')}</span>
        <div className="seg" role="group" aria-label={t('Difficulty')}>
          {DIFFICULTIES.map((d) => (
            <button key={d.id} type="button" aria-pressed={difficulty === d.id} onClick={() => setDifficulty(d.id)}>
              {d.label()}
            </button>
          ))}
        </div>
      </div>
      <input
        className="input"
        value={wishes}
        maxLength={600}
        onChange={(e) => setWishes(e.target.value)}
        placeholder={t('Optional: what to focus on (e.g. the formulas, exam style)')}
        aria-label={t('What to focus on')}
      />
      <button type="button" className="btn primary" onClick={() => void make()}>
        <IconQuiz size={16} />
        {t('Make quiz')}
        <CostTag action="quiz" chars={itemChars(item)} />
      </button>
    </div>
  );

  const emptyDesc =
    sourceWord === 'video'
      ? t('Noetix writes a quiz from this video, checks your answers and shows you what to review.')
      : sourceWord === 'webpage'
        ? t('Noetix writes a quiz from this page, checks your answers and shows you what to review.')
        : t('Noetix writes a quiz from this PDF, checks your answers and shows you what to review.');

  return (
    <div className="panel-body">
      <ErrorNote error={error} />
      {quizzes && quizzes.length === 0 ? (
        <div className="empty study-empty">
          <span className="study-icon">
            <IconQuiz size={26} />
          </span>
          <h3>{t('Test yourself')}</h3>
          <p>{emptyDesc}</p>
          {form}
        </div>
      ) : (
        <>
          <div className="slides-tab-head">
            <b>{quizzes?.length === 1 ? t('1 quiz') : t('{n} quizzes', { n: quizzes?.length ?? 0 })}</b>
            <button type="button" className="btn primary sm" onClick={() => setFormOpen((v) => !v)} aria-expanded={formOpen}>
              <IconQuiz size={15} />
              {t('New quiz')}
            </button>
          </div>
          {formOpen && form}
          <div className="study-list">
            {(quizzes ?? []).map((q) => (
              <div key={q.id} className="study-row">
                <button type="button" className="study-row-main" onClick={() => void open(q)}>
                  <b>{q.title}</b>
                  <small>
                    {t('{n} questions', { n: q.questionCount })} · {DIFFICULTIES.find((d) => d.id === q.difficulty)?.label()} ·{' '}
                    {formatDate(q.updatedAt)}
                  </small>
                </button>
                <span className={`score-pill${q.bestScore === null ? ' none' : ''}`}>
                  {q.bestScore === null ? t('Not taken yet') : t('Best {score}/{total}', { score: q.bestScore, total: q.questionCount })}
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t('Delete')}
                  title={t('Delete')}
                  onClick={() => setConfirmDelete(q)}
                >
                  <IconTrash size={15} />
                </button>
              </div>
            ))}
          </div>
        </>
      )}
      {confirmDelete && (
        <Modal title={t('Delete quiz')} onClose={() => setConfirmDelete(null)}>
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

function TakeQuiz({
  quiz,
  index,
  choices,
  onChoose,
  onNext,
  onQuit,
  onSeek,
  onJumpPage,
  error,
}: {
  quiz: Quiz;
  index: number;
  choices: (number | null)[];
  onChoose: (c: number) => void;
  onNext: () => void;
  onQuit: () => void;
  onSeek?: (s: number) => void;
  onJumpPage?: (p: number) => void;
  error: unknown;
}) {
  const q: QuizQuestion | undefined = quiz.questions[index];
  if (!q) return null;
  const chosen = choices[index] ?? null;
  const answered = chosen !== null;
  const last = index + 1 === quiz.questions.length;
  return (
    <div className="panel-body quiz-take" dir={quiz.dir}>
      <div className="quiz-top">
        <button type="button" className="icon-btn" onClick={onQuit} aria-label={t('Back to quizzes')} title={t('Back to quizzes')}>
          <IconX size={16} />
        </button>
        <div className="quiz-steps" aria-hidden="true">
          {quiz.questions.map((qq, i) => {
            const c = choices[i];
            const state = c === null || c === undefined ? (i === index ? 'now' : '') : c === qq.answer ? 'right' : 'wrong';
            return <span key={qq.id} className={state} />;
          })}
        </div>
        <small>{t('{done} of {total}', { done: index + 1, total: quiz.questions.length })}</small>
      </div>
      <h3 className="quiz-q">{q.question}</h3>
      <div className="quiz-options" role="radiogroup" aria-label={q.question}>
        {q.options.map((option, i) => {
          const state = !answered ? '' : i === q.answer ? ' right' : i === chosen ? ' wrong' : ' dim';
          return (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={chosen === i}
              className={`quiz-option${state}`}
              disabled={answered}
              onClick={() => onChoose(i)}
            >
              <span className="quiz-letter">
                {q.type === 'mcq' ? 'ABCD'[i] : ''}
                {answered && i === q.answer ? <IconCheck size={14} /> : answered && i === chosen ? <IconX size={14} /> : null}
              </span>
              <span>{option}</span>
            </button>
          );
        })}
      </div>
      {answered && (
        <div className={`quiz-explain ${chosen === q.answer ? 'right' : 'wrong'}`} role="status">
          <b>{chosen === q.answer ? t('Correct') : t('Not quite')}</b>
          {q.explanation && <p>{q.explanation}</p>}
          <SourceLink src={q.src} onSeek={onSeek} onJumpPage={onJumpPage} />
        </div>
      )}
      <ErrorNote error={error} />
      {answered && (
        <button type="button" className="btn primary" style={{ alignSelf: 'flex-end' }} onClick={onNext}>
          {last ? t('See my score') : t('Next question')}
          <IconArrowRight size={16} />
        </button>
      )}
    </div>
  );
}

function QuizResult({
  quiz,
  attempt,
  onRetry,
  onBack,
  onSeek,
  onJumpPage,
}: {
  quiz: Quiz;
  attempt: QuizAttempt;
  onRetry: () => void;
  onBack: () => void;
  onSeek?: (s: number) => void;
  onJumpPage?: (p: number) => void;
}) {
  const pct = attempt.total ? Math.round((attempt.score / attempt.total) * 100) : 0;
  const missed = quiz.questions.filter((q) => !attempt.answers.find((a) => a.questionId === q.id)?.correct);
  const verdict =
    pct >= 90 ? t('Excellent work!') : pct >= 70 ? t('Good job!') : pct >= 50 ? t('Getting there.') : t('Worth another look.');
  return (
    <div className="panel-body quiz-result" dir={quiz.dir}>
      <div className="quiz-score">
        <div className="quiz-ring" style={{ ['--pct' as string]: `${pct}%` }}>
          <b>{pct}%</b>
        </div>
        <div>
          <h3>{verdict}</h3>
          <p>{t('{score} of {total} right', { score: attempt.score, total: attempt.total })}</p>
        </div>
      </div>
      {missed.length > 0 && (
        <div className="quiz-review">
          <b>{t('What to review')}</b>
          {missed.map((q) => (
            <div key={q.id} className="quiz-review-item">
              <span>{q.question}</span>
              <small>
                <IconCheck size={12} /> {q.options[q.answer]}
              </small>
              {q.explanation && <p>{q.explanation}</p>}
              <SourceLink src={q.src} onSeek={onSeek} onJumpPage={onJumpPage} />
            </div>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <button type="button" className="btn" onClick={onBack}>
          {t('Back to quizzes')}
        </button>
        <button type="button" className="btn primary" onClick={onRetry}>
          {t('Try again')}
        </button>
      </div>
    </div>
  );
}
