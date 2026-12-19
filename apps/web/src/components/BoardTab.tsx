import '../board/board.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatDate, t } from '../i18n';
import { CostTag } from './Credits';
import { serverStage } from './GenProgress';
import { IconArrowRight, IconBoard, IconInfo, IconTrash, IconVolume } from './icons';
import { ErrorNote, Skeleton } from './ui';
import { VoicePicker } from '../board/VoicePicker';
import { WhiteboardCanvas } from '../board/WhiteboardCanvas';
import type { BoardMeta, BoardStep, BoardStyle } from '../board/types';
import {
  ApiError,
  deleteLesson,
  findRunningJob,
  getBoardLanguage,
  getLesson,
  getVoiceChoices,
  listLessons,
  listVoices,
  saveBoardLanguage,
  saveVoiceChoices,
  streamWhiteboard,
  type ItemDetail,
  type OutputLanguage,
  type SavedLesson,
  type TutorVoice,
} from '../lib/api';
import { itemChars } from '../lib/credits';
import { boardLanguage, boardLanguages } from '../lib/languages';
import { Link, useLeaveQuestion, useRouter } from '../lib/router';

const STYLES: { id: BoardStyle; label: () => string; hint: () => string }[] = [
  { id: 'simple', label: () => t('Simple'), hint: () => t('Everyday analogies and gentle step-by-step explanations') },
  { id: 'structured', label: () => t('Structured'), hint: () => t('Big picture, core mechanisms, diagrams, and takeaway') },
  { id: 'exam', label: () => t('Exam prep'), hint: () => t('Key definitions, formulas, comparisons, and common traps') },
];

/** How often a saved lesson that is still being drawn is polled for new steps. */
const FOLLOW_MS = 4000;

type Props = {
  item: ItemDetail;
  sourceWord: string;
  visible: boolean;
  onSeek?: (seconds: number) => void;
  onJumpPage?: (page: number) => void;
};

/** Interactive whiteboard tutor inside the YouTube or PDF study panel, side by side with the source. */
export function BoardTab({ item, sourceWord, visible, onSeek, onJumpPage }: Props) {
  const { navigate } = useRouter();
  const [activated, setActivated] = useState(visible);
  const [lessons, setLessons] = useState<{ items: SavedLesson[]; keepsLessons: boolean } | null>(null);
  const [voices, setVoices] = useState<TutorVoice[]>([]);
  const [choices, setChoices] = useState(getVoiceChoices);
  const [chosenLanguage, setChosenLanguage] = useState(getBoardLanguage);
  const [style, setStyle] = useState<BoardStyle>('structured');
  const [instructions, setInstructions] = useState('');
  const [formOpen, setFormOpen] = useState(false);

  const [inStudio, setInStudio] = useState(false);
  const [openedId, setOpenedId] = useState<string | null>(null);
  const [meta, setMeta] = useState<BoardMeta | null>(null);
  const [steps, setSteps] = useState<BoardStep[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [stage, setStage] = useState('');
  const [error, setError] = useState<unknown>(null);

  const abortRef = useRef<AbortController | null>(null);
  const pollRef = useRef<number>(0);
  const langRef = useRef(chosenLanguage);
  langRef.current = chosenLanguage;
  const styleRef = useRef(style);
  styleRef.current = style;
  const choicesRef = useRef(choices);
  choicesRef.current = choices;
  const instructionsRef = useRef(instructions);
  instructionsRef.current = instructions;

  useEffect(() => {
    if (visible) setActivated(true);
  }, [visible]);

  const reload = useCallback(() => {
    listLessons(item.id).then(setLessons).catch(setError);
  }, [item.id]);

  const stopActive = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    window.clearTimeout(pollRef.current);
    pollRef.current = 0;
  };

  useEffect(() => () => stopActive(), []);

  /** Starts a new lesson for this video/PDF, or follows one already being drawn. */
  const runLesson = useCallback(async (resume?: string) => {
    stopActive();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setInStudio(true);
    setOpenedId(null);
    setStreaming(true);
    setError(null);
    setMeta(null);
    setSteps([]);
    setStage(t('Preparing your whiteboard…'));
    try {
      await streamWhiteboard(
        {
          contentId: item.id,
          style: styleRef.current,
          language: langRef.current,
          voices: Object.values(choicesRef.current),
          instructions: instructionsRef.current,
        },
        {
          onStage: (m) => setStage(serverStage(m)),
          onMeta: (m) => setMeta(m),
          onReset: () => {
            setSteps([]);
            setMeta(null);
          },
          onStep: (_idx, step) => {
            setSteps((prev) => [...prev, step]);
          },
        },
        ctrl.signal,
        resume,
      );
      if (!ctrl.signal.aborted) {
        setInstructions('');
        setFormOpen(false);
        reload();
      }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      if (resume && cause instanceof ApiError && cause.status === 404) {
        setInStudio(false);
        reload();
        return;
      }
      setError(cause);
    } finally {
      if (!ctrl.signal.aborted) {
        setStreaming(false);
        setStage('');
      }
    }
  }, [item.id, reload]);

  /** Opens a saved lesson, and keeps polling if the server is still drawing it. */
  const openLesson = (lesson: SavedLesson) => {
    stopActive();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let shown = 0;
    const load = async () => {
      try {
        const saved = await getLesson(lesson.id, ctrl.signal);
        if (ctrl.signal.aborted) return;
        if (!shown) {
          setMeta(saved.meta);
          setSteps(saved.steps);
        } else {
          const fresh = saved.steps.slice(shown);
          if (fresh.length) setSteps((prev) => [...prev, ...fresh]);
        }
        shown = saved.steps.length;
        setStreaming(saved.lesson.drawing);
        setStage('');
        if (saved.lesson.drawing) pollRef.current = window.setTimeout(() => void load(), FOLLOW_MS);
      } catch (cause) {
        if (ctrl.signal.aborted) return;
        setStreaming(false);
        setStage('');
        setError(cause);
      }
    };
    setInStudio(true);
    setOpenedId(lesson.id);
    setError(null);
    setMeta(null);
    setSteps([]);
    setStreaming(true);
    setStage(t('Opening your whiteboard…'));
    void load();
  };

  useEffect(() => {
    if (!activated) return;
    let live = true;
    reload();
    listVoices().then((v) => { if (live) setVoices(v); }).catch(() => undefined);
    void findRunningJob(item.id, 'whiteboard').then((id) => {
      if (id && live) void runLesson(id);
    });
    return () => { live = false; };
  }, [activated, item.id, reload, runLesson]);

  const removeLesson = async (lesson: SavedLesson) => {
    if (!window.confirm(t('Delete “{title}”? This can’t be undone.', { title: lesson.title }))) return;
    try {
      await deleteLesson(lesson.id);
      setLessons((prev) => prev && { ...prev, items: prev.items.filter((x) => x.id !== lesson.id) });
    } catch (cause) {
      setError(cause);
    }
  };

  const egyptian = voices.some((v) => v.language === 'ar-EG');
  const language = boardLanguage(chosenLanguage, egyptian);
  const speaking = voices.filter((v) => v.language === language);
  const tutor = speaking.find((v) => v.id === choices[language]) ?? speaking[0];

  const pickLanguage = (id: OutputLanguage) => {
    setChosenLanguage(id);
    saveBoardLanguage(id);
  };
  const pickVoice = (id: string) => {
    const next = { ...choices, [language]: id };
    setChoices(next);
    saveVoiceChoices(next);
  };

  const unsaved = inStudio && !openedId && (meta ? !meta.boardId : lessons?.keepsLessons === false) && (streaming || steps.length > 0);
  const leaveQuestion = unsaved ? t('This lesson isn’t saved. If you leave, making it again uses credits again. Leave anyway?') : null;
  useLeaveQuestion(leaveQuestion);

  const resetLesson = () => {
    if (leaveQuestion && !window.confirm(leaveQuestion)) return;
    stopActive();
    setInStudio(false);
    setOpenedId(null);
    setStreaming(false);
    setStage('');
    setError(null);
    setSteps([]);
    setMeta(null);
    reload();
  };

  if (inStudio) {
    return (
      <WhiteboardCanvas
        embedded
        active={visible}
        meta={meta}
        steps={steps}
        streaming={streaming}
        stage={stage}
        error={error}
        unsaved={unsaved}
        onResetLesson={resetLesson}
        onSeek={onSeek}
        onJumpPage={onJumpPage}
        onOpenFullPage={meta?.boardId ? () => navigate(`/board?lesson=${meta.boardId}`) : undefined}
      />
    );
  }

  if (lessons === null && !error) {
    return <div className="panel-body"><Skeleton shape="rows" count={3} /></div>;
  }

  const activeStyle = STYLES.find((s) => s.id === style) ?? STYLES[1]!;

  const form = (
    <div className="study-form">
      <div className="board-tab-field">
        <span>{t('Teaching style')}</span>
        <div className="seg" role="radiogroup" aria-label={t('Teaching style')}>
          {STYLES.map((s) => (
            <button key={s.id} type="button" role="radio" aria-checked={style === s.id} aria-pressed={style === s.id} onClick={() => setStyle(s.id)}>
              {s.label()}
            </button>
          ))}
        </div>
        <p className="board-tab-hint">{activeStyle.hint()}</p>
      </div>

      <div className="voice-field">
        <div className="voice-head">
          <b>{t('Tutor’s voice')}</b>
          <label className="sr-only" htmlFor="panel-board-lang">{t('Language')}</label>
          <select id="panel-board-lang" className="select" value={language} onChange={(e) => pickLanguage(e.target.value as OutputLanguage)}>
            {boardLanguages(egyptian).map((l) => (
              <option key={l.id} value={l.id}>{t('Language: {name}', { name: l.label })}</option>
            ))}
          </select>
        </div>
        {tutor ? (
          <VoicePicker key={language} voices={speaking} value={tutor.id} onChange={pickVoice} />
        ) : (
          <p className="voice-hint">
            <IconVolume size={15} />
            {language === 'auto' && voices.length > 0 ? t('Choose a language to hear and pick its voices.') : t('Includes voice narration')}
          </p>
        )}
      </div>

      <input
        className="input"
        value={instructions}
        maxLength={600}
        onChange={(e) => setInstructions(e.target.value)}
        placeholder={t('For example: focus on the math intuition, or explain as if I am new to this topic.')}
        aria-label={t('Instructions for the tutor')}
      />

      {lessons && !lessons.keepsLessons && (
        <p className="board-unsaved">
          <IconInfo size={16} />
          <span>
            <b>{t('On the free plan, the lesson and its voice aren’t saved.')}</b>{' '}
            {t('If you leave the page, making it again uses credits again. To keep it, download it as a video before you leave.')}{' '}
            <Link to="/pricing">{t('See plans')}</Link>
          </span>
        </p>
      )}

      <button type="button" className="btn primary" onClick={() => void runLesson()} disabled={streaming}>
        <IconBoard size={16} />
        {t('Start whiteboard lesson')}
        <CostTag action="whiteboard" chars={itemChars(item)} />
        <IconArrowRight size={16} />
      </button>
    </div>
  );

  const items = lessons?.items ?? [];

  return (
    <div className="panel-body board-tab">
      <ErrorNote error={error} />
      {items.length === 0 ? (
        <div className="empty study-empty">
          <span className="study-icon"><IconBoard size={26} /></span>
          <h3>{t('Explain on whiteboard')}</h3>
          <p>{sourceWord === 'video' ? t('Watch this video explained step by step on a live whiteboard, right beside the player.') : t('Watch this PDF explained step by step on a live whiteboard, right beside the pages.')}</p>
          {form}
        </div>
      ) : (
        <>
          <div className="slides-tab-head">
            <b>{items.length === 1 ? t('1 whiteboard lesson') : t('{n} whiteboard lessons', { n: items.length })}</b>
            <button type="button" className="btn primary sm" onClick={() => setFormOpen((v) => !v)} aria-expanded={formOpen}>
              <IconBoard size={15} />
              {t('New lesson')}
            </button>
          </div>
          {formOpen && form}
          <div className="study-list">
            {items.map((lesson) => (
              <div key={lesson.id} className="study-row">
                <button type="button" className="study-row-main" onClick={() => openLesson(lesson)}>
                  <b><bdi>{lesson.title}</bdi></b>
                  <small>
                    {STYLES.find((s) => s.id === lesson.style)?.label()} · {formatDate(lesson.createdAt)}
                  </small>
                </button>
                <div className="board-tab-meta">
                  {lesson.drawing && <span className="sp-pill">{t('Drawing live…')}</span>}
                  <button type="button" className="icon-btn" aria-label={t('Delete')} title={t('Delete')} onClick={() => void removeLesson(lesson)}>
                    <IconTrash size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
