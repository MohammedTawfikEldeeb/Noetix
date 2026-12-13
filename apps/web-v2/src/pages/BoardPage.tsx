import { useEffect, useMemo, useRef, useState } from 'react';
import { t, formatDate, formatNumber } from '../i18n';
import { CostTag } from '../components/Credits';
import { serverStage } from '../components/GenProgress';
import { IconArrowRight, IconBoard, IconCheck, IconTrash, IconInfo, IconUpload, IconVolume, PdfMark } from '../components/icons';
import { ErrorNote, SourcePicker, Stage, type SourceKind } from '../components/ui';
import { BoardExample } from '../board/BoardExample';
import { VoicePicker } from '../board/VoicePicker';
import { WhiteboardCanvas } from '../board/WhiteboardCanvas';
import { type BoardMeta, type BoardStep, type BoardStyle } from '../board/types';
import {
  ApiError,
  deleteLesson,
  findRunningJob,
  getLesson,
  getBoardLanguage,
  getVoiceChoices,
  listLessons,
  listLibrary,
  listVoices,
  loadTranscript,
  savePdf,
  saveText,
  saveBoardLanguage,
  saveVoiceChoices,
  streamWhiteboard,
  youtubeId,
  type LibraryItem,
  type OutputLanguage,
  type SavedLesson,
  type TutorVoice,
} from '../lib/api';
import { boardLanguage, boardLanguages } from '../lib/languages';
import { extractWebPdf } from '../lib/pdf-extract';
import { saveWebPdf } from '../lib/pdf-store';
import { Link, useLeaveQuestion, useRouter } from '../lib/router';
import { SourceBadge } from './HomePage';

const STYLES: { id: BoardStyle; label: string; hint: string }[] = [
  { id: 'simple', label: t('Simple'), hint: t('Everyday analogies and gentle step-by-step explanations') },
  { id: 'structured', label: t('Structured'), hint: t('Big picture, core mechanisms, diagrams, and takeaway') },
  { id: 'exam', label: t('Exam prep'), hint: t('Key definitions, formulas, comparisons, and common traps') },
];

/** How often a lesson that is still being made elsewhere is looked at again. */
const FOLLOW_MS = 4000;

export function BoardPage() {
  const { search, navigate } = useRouter();
  const lessonId = search.get('lesson');
  const presetContent = search.get('content');
  const autoStart = search.get('auto') === '1';

  const [text, setText] = useState('');
  const [kind, setKind] = useState<SourceKind>('youtube');
  const [link, setLink] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [library, setLibrary] = useState<LibraryItem[]>([]);
  const [picked, setPicked] = useState<string | null>(presetContent);
  const [style, setStyle] = useState<BoardStyle>('structured');
  const [chosenLanguage, setChosenLanguage] = useState(getBoardLanguage);
  const [instructions, setInstructions] = useState('');
  const [voices, setVoices] = useState<TutorVoice[]>([]);
  const [choices, setChoices] = useState(getVoiceChoices);
  const egyptian = voices.some((v) => v.language === 'ar-EG');
  const language = boardLanguage(chosenLanguage, egyptian);

  const [lessons, setLessons] = useState<{ items: SavedLesson[]; keepsLessons: boolean } | null>(null);
  const [inStudio, setInStudio] = useState(Boolean(lessonId));
  const [meta, setMeta] = useState<BoardMeta | null>(null);
  const [steps, setSteps] = useState<BoardStep[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [stage, setStage] = useState('');
  const [error, setError] = useState<unknown>(null);

  const fileRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  // As chosen: the server knows which dialects it can speak, even before the voices have loaded here.
  const langRef = useRef(chosenLanguage);
  langRef.current = chosenLanguage;
  const styleRef = useRef(style);
  styleRef.current = style;

  useEffect(() => {
    listVoices()
      .then(setVoices)
      .catch(() => undefined);
    listLibrary({ limit: 8 })
      .then((r) => setLibrary(r.items))
      .catch(() => undefined);
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  /** Makes a new lesson, or with `resume` follows one already being made. */
  const runLesson = async (resolvedContentId: string, signal?: AbortSignal, resume?: string) => {
    setInStudio(true);
    setStreaming(true);
    setError(null);
    setMeta(null);
    setSteps([]);
    setStage(t('Preparing your whiteboard…'));
    // From here on a reload finds this lesson again, and never makes (and charges for) another one.
    window.history.replaceState({}, '', `/board?content=${resolvedContentId}`);
    try {
      await streamWhiteboard(
        {
          contentId: resolvedContentId,
          style: styleRef.current,
          language: langRef.current,
          voices: Object.values(choices),
          instructions,
        },
        {
          onStage: (m) => setStage(serverStage(m)),
          onMeta: (m) => {
            setMeta(m);
            if (m.boardId) window.history.replaceState({}, '', `/board?lesson=${m.boardId}`);
          },
          onReset: () => {
            setSteps([]);
            setMeta(null);
          },
          onStep: (_idx, step) => {
            setSteps((prev) => [...prev, step]);
          },
        },
        signal,
        resume,
      );
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      // It ended just before this page came back: there is nothing to follow.
      if (resume && cause instanceof ApiError && cause.status === 404) { setInStudio(false); return; }
      setError(cause);
    } finally {
      if (!signal?.aborted) {
        setStreaming(false);
        setStage('');
      }
    }
  };

  useEffect(() => {
    if (!presetContent) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const timer = window.setTimeout(() => {
      if (autoStart) { void runLesson(presetContent, ctrl.signal); return; }
      void findRunningJob(presetContent, 'whiteboard').then((id) => {
        // Not when another lesson was started meanwhile.
        if (id && !ctrl.signal.aborted) void runLesson(presetContent, ctrl.signal, id);
      });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetContent, autoStart]);

  useEffect(() => {
    if (inStudio) return;
    listLessons().then(setLessons).catch(() => undefined);
  }, [inStudio]);

  // A lesson that was kept. One that is still being made goes on growing here.
  useEffect(() => {
    if (!lessonId) return;
    const ctrl = new AbortController();
    let timer = 0;
    let shown = 0;
    const load = async () => {
      try {
        const saved = await getLesson(lessonId, ctrl.signal);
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
        if (saved.lesson.drawing) timer = window.setTimeout(() => void load(), FOLLOW_MS);
      } catch (cause) {
        if (ctrl.signal.aborted) return;
        setStreaming(false);
        setStage('');
        setError(cause);
      }
    };
    setInStudio(true);
    setError(null);
    setMeta(null);
    setSteps([]);
    setStreaming(true);
    setStage(t('Opening your whiteboard…'));
    void load();
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
      setInStudio(false);
      setStreaming(false);
      setSteps([]);
      setMeta(null);
    };
  }, [lessonId]);

  const removeLesson = async (lesson: SavedLesson) => {
    if (!window.confirm(t('Delete “{title}”? This can’t be undone.', { title: lesson.title }))) return;
    try {
      await deleteLesson(lesson.id);
      setLessons((prev) => prev && { ...prev, items: prev.items.filter((item) => item.id !== lesson.id) });
    } catch (cause) {
      setError(cause);
    }
  };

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

  const pickedItem = useMemo(() => library.find((i) => i.id === picked) ?? null, [library, picked]);
  const ready = Boolean(
    text.trim().length >= 200 ||
      picked ||
      (kind === 'youtube' && youtubeId(link)) ||
      (kind === 'pdf' && file),
  );
  const why =
    text.trim() && text.trim().length < 200
      ? t('Paste at least a few paragraphs (200+ characters).')
      : '';

  const start = async () => {
    if (!ready || streaming) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setError(null);
    setInStudio(true);
    setStreaming(true);
    setMeta(null);
    setSteps([]);

    try {
      let contentId: string;
      if (text.trim().length >= 200) {
        setStage(t('Saving your text…'));
        const firstLine = text.trim().split('\n')[0]!.slice(0, 120);
        contentId = (await saveText(firstLine, text.trim())).id;
      } else if (picked) {
        contentId = picked;
      } else if (kind === 'youtube') {
        const id = youtubeId(link);
        if (!id) throw new Error(t('That doesn’t look like a YouTube link.'));
        setStage(t('Loading the video transcript…'));
        const tx = await loadTranscript(id, ctrl.signal);
        if (!tx.contentId) throw new Error(t('Could not load the transcript.'));
        contentId = tx.contentId;
      } else if (file) {
        setStage(t('Reading the PDF…'));
        const saved = await saveWebPdf(file);
        const pdf = await extractWebPdf(saved.bytes, (d, tot) =>
          setStage(t('Reading page {done} of {total}…', { done: d, total: tot })),
        );
        const item = await savePdf({
          fileName: file.name,
          title: pdf.title || file.name.replace(/\.pdf$/i, ''),
          fileSha256: saved.id,
          pages: pdf.pages,
          outline: pdf.outline,
        });
        contentId = item.id;
      } else {
        return;
      }

      await runLesson(contentId, ctrl.signal);
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setError(cause);
      setStreaming(false);
      setStage('');
    }
  };

  // On the free plan nothing is kept: leaving the lesson loses it, and making it again is paid for again.
  const unsaved = inStudio && !lessonId && (meta ? !meta.boardId : lessons?.keepsLessons === false) && (streaming || steps.length > 0);
  const leaveQuestion = unsaved ? t('This lesson isn’t saved. If you leave, making it again uses credits again. Leave anyway?') : null;
  useLeaveQuestion(leaveQuestion);

  const resetLesson = () => {
    if (leaveQuestion && !window.confirm(leaveQuestion)) return;
    abortRef.current?.abort();
    setInStudio(false);
    setStreaming(false);
    setStage('');
    setError(null);
    setSteps([]);
    setMeta(null);
    navigate('/board', { replace: true });
  };

  if (inStudio) {
    return (
      <main className="main">
        <WhiteboardCanvas
          meta={meta}
          steps={steps}
          streaming={streaming}
          stage={stage}
          error={error}
          unsaved={unsaved}
          onResetLesson={resetLesson}
        />
      </main>
    );
  }

  return (
    <main className="main glow-tr-bl">
      <div className="page">
        <div className="row" style={{ alignItems: 'center', gap: 24 }}>
          <div className="grow" style={{ flex: '1 1 420px', gap: 12 }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--blue-ink)', fontWeight: 700, fontSize: 13 }}>
              <IconBoard size={18} />
              <span>{t('AI Whiteboard Tutor')}</span>
            </div>
            <h1 className="page-title">
              {t('Watch it explained on a live whiteboard')}
              <span className="dot">.</span>
            </h1>
            <p className="page-lede">
              {t('Paste a YouTube link, drop a PDF, or paste your notes. Noetix sketches diagrams, formulas, and key points step by step while talking you through them.')}
            </p>
          </div>
        </div>

        {/* Someone who came here with a video or PDF already knows what they want. */}
        {!presetContent && <BoardExample />}

        <section className="form-card" aria-label={t('Start a whiteboard lesson')}>
          <div className="or-split">
            <div className="col">
              <label className="field" htmlFor="board-paste">
                <b style={{ color: 'var(--ink)', fontSize: 14 }}>{t('Paste your text')}</b>
              </label>
              <textarea
                id="board-paste"
                className="textarea"
                rows={8}
                placeholder={t('Lecture notes, an article, a chapter…')}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  if (e.target.value) setPicked(null);
                }}
              />
              <small style={{ color: why ? 'var(--red-ink)' : 'var(--muted-2)' }}>
                {why || t('{n} characters', { n: formatNumber(text.trim().length) })}
              </small>
            </div>

            <div className="or-mark">
              <i />
              {t('OR')}
              <i />
            </div>

            <div className="col">
              <b style={{ fontSize: 14 }}>{t('From YouTube or a PDF')}</b>
              <div className="mini-omni">
                <SourcePicker
                  value={kind}
                  onChange={(k) => {
                    setKind(k === 'web' ? 'youtube' : k);
                    setPicked(null);
                  }}
                  only={['youtube', 'pdf']}
                />
                {kind === 'youtube' ? (
                  <>
                    <label className="sr-only" htmlFor="board-link">
                      {t('YouTube link')}
                    </label>
                    <input
                      id="board-link"
                      placeholder={t('Paste a YouTube link…')}
                      value={link}
                      onChange={(e) => {
                        setLink(e.target.value);
                        setPicked(null);
                        setText('');
                      }}
                    />
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn"
                    style={{ flex: 1, height: 40, border: 0, justifyContent: 'flex-start', background: 'transparent' }}
                    onClick={() => fileRef.current?.click()}
                  >
                    {file ? (
                      <>
                        <PdfMark size={18} />
                        {file.name}
                      </>
                    ) : (
                      <>
                        <IconUpload size={16} />
                        {t('Choose a PDF')}
                      </>
                    )}
                  </button>
                )}
                <input
                  ref={fileRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  hidden
                  onChange={(e) => {
                    setFile(e.target.files?.[0] ?? null);
                    setPicked(null);
                    setText('');
                  }}
                />
              </div>

              <span style={{ fontSize: 12.5, color: 'var(--muted-2)', marginTop: 8 }}>
                {t('Or pick from your library')}
              </span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {presetContent && !pickedItem && picked === presetContent && (
                  <button type="button" className="pick-row on" onClick={() => setPicked(null)}>
                    <span className="t">{t('The item you just opened')}</span>
                    <IconCheck size={16} style={{ color: 'var(--blue)' }} />
                  </button>
                )}
                {library.length === 0 && !presetContent && (
                  <span style={{ fontSize: 13, color: 'var(--muted-2)' }}>{t('Nothing saved yet.')}</span>
                )}
                {library.slice(0, 5).map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    className={`pick-row${picked === it.id ? ' on' : ''}`}
                    onClick={() => {
                      setPicked(picked === it.id ? null : it.id);
                      setText('');
                      setLink('');
                      setFile(null);
                    }}
                  >
                    <SourceBadge type={it.source_type} />
                    <span className="t">{it.title}</span>
                    {picked === it.id && <IconCheck size={16} style={{ color: 'var(--blue)' }} />}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="divider" />

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <b style={{ fontSize: 14 }}>{t('Teaching style')}</b>
            <div className="style-grid" role="radiogroup" aria-label={t('Teaching style')}>
              {STYLES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={style === s.id}
                  className={`radio-card${style === s.id ? ' on' : ''}`}
                  onClick={() => setStyle(s.id)}
                >
                  <b>{s.label}</b>
                  <small>{s.hint}</small>
                </button>
              ))}
            </div>
          </div>

          <div className="voice-field">
            <div className="voice-head">
              <b>{t('Tutor’s voice')}</b>
              <label className="sr-only" htmlFor="board-lang">
                {t('Language')}
              </label>
              <select id="board-lang" className="select" value={language} onChange={(e) => pickLanguage(e.target.value as OutputLanguage)}>
                {boardLanguages(egyptian).map((l) => (
                  <option key={l.id} value={l.id}>
                    {t('Language: {name}', { name: l.label })}
                  </option>
                ))}
              </select>
            </div>
            {tutor ? (
              // A new language starts with its samples silent.
              <VoicePicker key={language} voices={speaking} value={tutor.id} onChange={pickVoice} />
            ) : (
              <p className="voice-hint">
                <IconVolume size={16} />
                {language === 'auto' && voices.length > 0 ? t('Choose a language to hear and pick its voices.') : t('Includes voice narration')}
              </p>
            )}
          </div>

          <label className="field" htmlFor="board-wishes">
            <b style={{ color: 'var(--ink)', fontSize: 14 }}>
              {t('Instructions for the tutor')}{' '}
              <span style={{ fontWeight: 400, color: 'var(--muted-2)' }}>{t('optional')}</span>
            </b>
            <textarea
              id="board-wishes"
              className="textarea"
              rows={2}
              maxLength={600}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder={t('For example: focus on the math intuition, or explain as if I am new to this topic.')}
            />
          </label>

          {lessons && !lessons.keepsLessons && (
            <p className="board-unsaved">
              <IconInfo size={17} />
              <span>
                <b>{t('On the free plan, the lesson and its voice aren’t saved.')}</b>{' '}
                {t('If you leave the page, making it again uses credits again. To keep it, download it as a video before you leave.')}{' '}
                <Link to="/pricing">{t('See plans')}</Link>
              </span>
            </p>
          )}

          <div className="row">
            <button
              type="button"
              className="btn primary lg"
              style={{ marginInlineStart: 'auto' }}
              onClick={() => void start()}
              disabled={!ready}
            >
              {t('Start whiteboard lesson')}
              <CostTag action="whiteboard" chars={text.trim().length >= 200 ? text.length : undefined} />
              <IconArrowRight size={18} />
            </button>
          </div>

          {stage && <Stage text={stage} />}
          <ErrorNote error={error} />
        </section>

        {lessons && (lessons.items.length > 0 || !lessons.keepsLessons) && (
          <section className="board-recent" aria-label={t('Recent whiteboards')}>
            <h2>{t('Recent whiteboards')}</h2>
            {!lessons.keepsLessons && (
              <p className="muted">
                {t('On a paid plan your lessons are kept here, so you can watch them again for free.')}{' '}
                <Link to="/pricing">{t('See plans')}</Link>
              </p>
            )}
            <div className="sp-list">
              {lessons.items.map((lesson) => (
                <div key={lesson.id} className="sp-row">
                  <SourceBadge type={lesson.sourceType} />
                  <button type="button" className="sp-row-main" onClick={() => navigate(`/board?lesson=${lesson.id}`)}>
                    <b><bdi>{lesson.title}</bdi></b>
                    <small>
                      <span dir="auto">{lesson.sourceTitle}</span> · {STYLES.find((s) => s.id === lesson.style)?.label} · {formatDate(lesson.createdAt)}
                    </small>
                  </button>
                  {lesson.drawing && <span className="sp-pill">{t('Drawing live…')}</span>}
                  <div className="sp-row-tools">
                    <button type="button" className="icon-btn" aria-label={t('Delete')} title={t('Delete')} onClick={() => void removeLesson(lesson)}>
                      <IconTrash size={15} />
                    </button>
                  </div>
                  <button type="button" className="btn sm" onClick={() => navigate(`/board?lesson=${lesson.id}`)}>{t('Watch')}</button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
