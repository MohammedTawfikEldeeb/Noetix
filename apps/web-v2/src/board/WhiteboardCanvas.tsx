import './board.css';
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { t } from '../i18n';
import {
  IconDownload, IconExpand, IconExternal, IconInfo, IconMoon, IconPause, IconPlay, IconPlus, IconSkipBack, IconSkipForward, IconSun, IconVolume, IconVolumeOff, IconX,
} from '../components/icons';
import { ErrorNote, Stage } from '../components/ui';
import { formatSeconds } from '../lib/api';
import { WIDE, buildFilm, panelShape, phoneShape, reactionTo, type AskCard, type BoardShape, type Rect } from './film';
import { finishedPages, paintBoard } from './paint';
import { BoardPlayer } from './player';
import { createPortal } from 'react-dom';
import { isPhone } from '../lib/phone';
import { exportWhiteboardVideo, type ExportedVideo, type VideoExportProgress, type VideoFormat } from './videoExport';
import { VideoReady } from './VideoReady';
import type { BoardMeta, BoardStep, BoardTheme } from './types';

const THEME_KEY = 'noetix.v2.boardTheme';
const SPEEDS = [0.75, 1, 1.25, 1.5] as const;

const percent = (value: number, of: number) => `${(value / of) * 100}%`;
const placed = (rect: Rect, { w, h }: BoardShape): CSSProperties => ({
  left: percent(rect.x, w), top: percent(rect.y, h), width: percent(rect.w, w), height: percent(rect.h, h),
});
/** A phone held upright gets the lesson as a reel. The same question as in board.css. */
const UPRIGHT = '(max-width: 760px) and (orientation: portrait)';

export function savedTheme(): BoardTheme {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === 'chalk' || saved === 'white') return saved;
  return document.documentElement.dataset.theme === 'dark' ? 'chalk' : 'white';
}

/** The answers of the question drawn on the board, as real buttons over their drawings. */
export function AnswerButtons({ card, shape, question, options, onAnswer }: { card: AskCard; shape: BoardShape; question: string; options: string[]; onAnswer: (choice: number | null) => void }) {
  return (
    <div className="board-answers" dir="ltr" role="group" aria-label={question}>
      {card.options.map((option, i) => (
        <button key={i} type="button" style={placed(option.rect, shape)} aria-label={options[i]} onClick={() => onAnswer(i)} />
      ))}
      <button
        type="button"
        className="board-show-me"
        style={{ top: percent(Math.min(card.rect.y + card.rect.h + 14, shape.h - 52), shape.h) }}
        onClick={() => onAnswer(null)}
      >
        {t('Show me the answer')}
      </button>
    </div>
  );
}

export function WhiteboardCanvas({
  meta, steps, streaming, stage, error, unsaved, onResetLesson,
  embedded = false, active = true, onSeek, onJumpPage, onOpenFullPage,
}: {
  meta: BoardMeta | null;
  steps: BoardStep[];
  streaming: boolean;
  stage: string;
  error: unknown;
  /** The lesson is lost when the page is left (the free plan). */
  unsaved: boolean;
  onResetLesson: () => void;
  /** Shown inside a workspace side panel beside a video or PDF. */
  embedded?: boolean;
  /** False while its tab is hidden: pauses playback and ignores keys. */
  active?: boolean;
  onSeek?: (seconds: number) => void;
  onJumpPage?: (page: number) => void;
  onOpenFullPage?: () => void;
}) {
  const [player] = useState(() => new BoardPlayer());
  const { status, step, index, ready, open } = useSyncExternalStore(player.subscribe, player.getState);
  const [voice, setVoice] = useState(true);
  const [theme, setTheme] = useState<BoardTheme>(savedTheme);
  const [speedIdx, setSpeedIdx] = useState(1);
  const [exporting, setExporting] = useState<VideoExportProgress | null>(null);
  const [made, setMade] = useState<ExportedVideo | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [prints, setPrints] = useState<string[]>([]);

  const shellRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const exportRef = useRef<AbortController | null>(null);
  const downloadRef = useRef<HTMLDivElement>(null);
  const [noticed, setNoticed] = useState(false);
  const [shape, setShape] = useState<BoardShape>(WIDE);

  const speed = SPEEDS[speedIdx]!;
  const dir = meta?.dir ?? 'ltr';
  const playing = status === 'playing' || status === 'waiting' || status === 'question';

  useEffect(() => {
    player.attach(canvasRef.current);
    player.start();
    return () => {
      player.stop();
      player.voice.dispose();
      exportRef.current?.abort();
    };
  }, [player]);

  useEffect(() => player.setLesson(meta, steps, streaming), [player, meta, steps, streaming]);
  useEffect(() => player.setTheme(theme), [player, theme]);
  useEffect(() => player.setRate(speed), [player, speed]);
  useEffect(() => player.setVoice(voice), [player, voice]);
  useEffect(() => { if (!active) player.pause(); }, [active, player]);

  // The board keeps its shape and fills the room there is. On an upright phone or a tall side panel it lays out vertically.
  useEffect(() => {
    const viewport = viewportRef.current;
    const board = boardRef.current;
    const canvas = canvasRef.current;
    if (!viewport || !board || !canvas) return;
    const fit = () => {
      const room = { w: viewport.clientWidth, h: viewport.clientHeight };
      const next = window.matchMedia(UPRIGHT).matches
        ? phoneShape(room.w, room.h)
        : embedded && document.fullscreenElement !== shellRef.current && room.h > room.w * 1.15
          ? panelShape(room.w, room.h)
          : WIDE;
      const width = Math.floor(Math.min(room.w, (room.h * next.w) / next.h));
      if (width <= 0) return;
      player.setShape(next);
      setShape((now) => (now.w === next.w && now.h === next.h ? now : next));
      board.style.width = `${width}px`;
      board.style.height = `${Math.round((width * next.h) / next.w)}px`;
      const pixels = Math.round(Math.min(2560, width * Math.max(1, window.devicePixelRatio || 1)));
      const high = Math.round((pixels * next.h) / next.w);
      if (canvas.width !== pixels || canvas.height !== high) {
        canvas.width = pixels;
        canvas.height = high;
      }
      player.redraw();
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [player, embedded]);

  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select') || event.ctrlKey || event.metaKey || event.altKey) return;
      if (embedded && document.fullscreenElement !== shellRef.current && !shellRef.current?.contains(target)) return;
      if (event.code === 'Space') {
        if (target?.closest('button')) return;
        event.preventDefault();
        player.toggle();
      } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        if ((event.key === 'ArrowRight') === (dir === 'ltr')) player.next();
        else player.previous();
      } else if (open && /^[1-4]$/.test(event.key) && step?.kind === 'ask' && Number(event.key) <= step.options.length) {
        player.answer(Number(event.key) - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, embedded, player, dir, open, step]);

  useEffect(() => {
    if (!choosing) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !downloadRef.current?.contains(event.target as Node)) setChoosing(false);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', close);
    };
  }, [choosing]);

  useEffect(() => {
    if (!prints.length) return;
    const done = () => setPrints([]);
    window.addEventListener('afterprint', done, { once: true });
    const timer = window.setTimeout(() => window.print(), 250);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', done);
    };
  }, [prints]);

  const switchTheme = () => {
    const next: BoardTheme = theme === 'white' ? 'chalk' : 'white';
    setTheme(next);
    localStorage.setItem(THEME_KEY, next);
  };

  const switchFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void shellRef.current?.requestFullscreen().catch(() => undefined);
  };

  const print = () => {
    player.pause();
    const canvas = document.createElement('canvas');
    canvas.width = 1920;
    canvas.height = 1080;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(canvas.width / WIDE.w, canvas.width / WIDE.w);
    // On paper the pages are wide, whatever it is watched on.
    const film = player.film.shape === WIDE ? player.film : buildFilm(player.film.steps.map((item) => item.step), player.film.dir, WIDE);
    setPrints(finishedPages(film).map((frame) => {
      paintBoard(ctx, film, frame, 'white');
      return canvas.toDataURL('image/png');
    }));
  };

  const downloadVideo = async (format: VideoFormat) => {
    setChoosing(false);
    if (exporting) return;
    player.pause();
    setExportError(null);
    const ctrl = new AbortController();
    exportRef.current = ctrl;
    setExporting({ phase: 'audio', percent: 0 });
    try {
      const video = await exportWhiteboardVideo({
        film: player.film, format, meta, theme, voice: player.voice, signal: ctrl.signal, onProgress: setExporting,
      });
      if (isPhone()) { setMade(video); return; }
      if (voice && !video.sound.voiced) setExportError(t('This video has no sound: the voice could not be loaded.'));
      const { blob, filename } = video;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (cause) {
      if (!ctrl.signal.aborted) {
        console.error(cause);
        setExportError(t('Could not export video right now.'));
      }
    } finally {
      if (exportRef.current === ctrl) exportRef.current = null;
      setExporting(null);
    }
  };

  const locked = streaming || !ready || Boolean(exporting);
  const card = open && step?.kind === 'ask' ? player.film.steps[index]?.card : undefined;
  const subtitle = !step ? '' : step.kind === 'ask' && !open ? reactionTo(step, player.replies.get(step.id) ?? null) : step.say;

  return (
    <div
      ref={shellRef}
      className={`board-shell${embedded ? ' embedded' : ''}`}
      data-board-theme={theme}
      data-active={active ? 'true' : 'false'}
      dir={dir}
      tabIndex={embedded ? -1 : undefined}
    >
      <header className="board-topbar">
        <button type="button" className="board-ctrl-btn board-exit" onClick={onResetLesson} aria-label={t('Close')} title={t('Close')}><IconX size={18} /></button>
        <div className="board-title-group">
          <h1>{meta?.title || t('Whiteboard')}</h1>
          {streaming ? (
            <span className="board-pill live" role="status">
              <span className="board-live-dot" aria-hidden="true" />
              {stage || t('Drawing live…')}
            </span>
          ) : ready > 0 && (
            <span className="board-pill">{t('Step {n} of {total}', { n: index + 1, total: ready })}</span>
          )}
        </div>

        <div className="board-top-actions">
          <button type="button" className="board-ctrl-btn" onClick={switchTheme} title={t('Switch board surface')}>
            {theme === 'white' ? <IconMoon size={15} /> : <IconSun size={15} />}
            <span>{theme === 'white' ? t('Chalkboard') : t('Whiteboard')}</span>
          </button>
          <div ref={downloadRef} className="board-download">
            <button type="button" className="board-ctrl-btn" onClick={() => setChoosing((on) => !on)} disabled={locked} title={t('Download video')} aria-haspopup="menu" aria-expanded={choosing}>
              <IconDownload size={15} />
              <span>{t('Video')}</span>
            </button>
            {choosing && !locked && (
              <div className="board-download-menu" role="menu" aria-label={t('Download video')}>
                <button type="button" role="menuitem" onClick={() => void downloadVideo('video')}>
                  <i className="wide" aria-hidden="true" />
                  <span><b>{t('Video')}</b><small>{t('Wide, 16:9')}</small></span>
                </button>
                <button type="button" role="menuitem" onClick={() => void downloadVideo('reel')}>
                  <i className="tall" aria-hidden="true" />
                  <span><b>{t('Reel')}</b><small>{t('Upright, 9:16, for Reels, Shorts and TikTok')}</small></span>
                </button>
                <button type="button" role="menuitem" className="board-menu-pdf" onClick={() => { setChoosing(false); print(); }}>
                  <i className="sheet" aria-hidden="true" />
                  <span><b>{t('PDF')}</b><small>{t('Print or save as PDF')}</small></span>
                </button>
              </div>
            )}
          </div>
          <button type="button" className="board-ctrl-btn board-wide-only" onClick={print} disabled={locked} title={t('Print or save as PDF')}>
            <IconDownload size={15} />
            <span>{t('PDF')}</span>
          </button>
          <button type="button" className="board-ctrl-btn board-wide-only" onClick={onResetLesson}>
            <IconPlus size={15} />
            <span>{t('New lesson')}</span>
          </button>
          {onOpenFullPage && (
            <button type="button" className="board-ctrl-btn" onClick={onOpenFullPage} title={t('Open in full page')} aria-label={t('Open in full page')}>
              <IconExternal size={15} />
            </button>
          )}
          <button type="button" className="board-ctrl-btn board-fullscreen-btn" onClick={switchFullscreen} title={t('Full screen')} aria-label={t('Full screen')}>
            <IconExpand size={15} />
          </button>
        </div>
      </header>

      {unsaved && !noticed && (
        <div className="board-unsaved-bar" role="note">
          <IconInfo size={16} />
          <span>
            <b>{t('On the free plan, the lesson and its voice aren’t saved.')}</b>{' '}
            {t('If you leave the page, making it again uses credits again. To keep it, download it as a video before you leave.')}{' '}
            <a href="/pricing" target="_blank" rel="noreferrer">{t('See plans')}</a>
          </span>
          <button type="button" className="board-ctrl-btn" onClick={() => setNoticed(true)}>{t('Got it')}</button>
        </div>
      )}

      {(exporting || exportError) && (
        <div className="board-export-bar" role="status" aria-live="polite">
          {exporting ? (
            <>
              <span className="spinner" style={{ width: 14, height: 14 }} aria-hidden="true" />
              <span className="board-export-label">
                {exporting.phase === 'audio'
                  ? t('Preparing audio {n}/{total}…', { n: exporting.current ?? 0, total: exporting.total ?? ready })
                  : exporting.phase === 'mux' ? t('Finalizing video…') : exporting.phase === 'tap' ? t('Tap here to start making the video') : t('Rendering video {pct}%…', { pct: exporting.percent })}
              </span>
              <div className="board-export-track" aria-hidden="true">
                <span style={{ width: `${Math.max(4, exporting.percent)}%` }} />
              </div>
              <button type="button" className="board-ctrl-btn" onClick={() => exportRef.current?.abort()}>{t('Cancel')}</button>
            </>
          ) : (
            <>
              <span className="board-export-error">{exportError}</span>
              <button type="button" className="board-ctrl-btn" onClick={() => setExportError(null)}>{t('Close')}</button>
            </>
          )}
        </div>
      )}

      {Boolean(error) && <div className="board-error"><ErrorNote error={error} /></div>}

      <div ref={viewportRef} className="board-viewport">
        <div ref={boardRef} className="board-stage">
          <canvas
            ref={canvasRef}
            role="img"
            aria-label={meta?.title || t('Whiteboard')}
            onClick={() => {
              if (embedded) shellRef.current?.focus();
              if (ready && !open) player.toggle();
            }}
          />
          {!ready && streaming && <div className="board-cover"><Stage text={stage || t('Setting up the whiteboard…')} /></div>}
          {card && step?.kind === 'ask' && (
            <AnswerButtons card={card} shape={shape} question={step.question} options={step.options} onAnswer={(choice) => player.answer(choice)} />
          )}
          {!open && (status === 'paused' || status === 'ended') && (
            <button type="button" className="board-big-play" onClick={() => player.play()} aria-label={status === 'ended' ? t('Play again') : t('Play')}>
              <IconPlay size={34} />
            </button>
          )}
        </div>
      </div>

      <div className="board-foot">
      {(!voice || !step?.voice) && subtitle && <p className="board-subtitle" dir="auto">{subtitle}</p>}

      <footer className="board-dock">
        <div className="board-dock-inner">
          <div className="board-controls-row">
            <button type="button" className="board-ctrl-btn" disabled={index <= 0} onClick={() => player.previous()} aria-label={t('Previous step')}>
              <IconSkipBack size={15} />
            </button>
            <button type="button" className="btn primary sm" disabled={!ready} onClick={() => player.toggle()}>
              {playing ? <IconPause size={15} /> : <IconPlay size={15} />}
              <span>{playing ? t('Pause') : status === 'ended' ? t('Play again') : t('Play')}</span>
            </button>
            <button type="button" className="board-ctrl-btn" disabled={!ready || index >= ready - 1} onClick={() => player.next()} aria-label={t('Next step')}>
              <IconSkipForward size={15} />
            </button>

            <div className="board-dots-bar" role="group" aria-label={t('Lesson progress')}>
              {player.film.steps.map(({ step: item }, i) => (
                <button
                  key={item.id}
                  type="button"
                  className={`board-step-dot${i === index ? ' active' : i < index ? ' done' : ''}${item.kind === 'ask' ? ' ask' : ''}`}
                  aria-label={t('Step {n}', { n: i + 1 })}
                  onClick={() => player.goTo(i)}
                />
              ))}
            </div>

            {step?.src?.t !== undefined && onSeek && (
              <button
                type="button"
                className="board-ctrl-btn board-src-btn"
                onClick={() => { player.pause(); onSeek(step.src!.t!); }}
                title={t('Jump to this moment')}
              >
                <IconPlay size={11} />
                <span>{formatSeconds(step.src.t)}</span>
              </button>
            )}
            {step?.src?.p !== undefined && onJumpPage && (
              <button
                type="button"
                className="board-ctrl-btn board-src-btn"
                onClick={() => onJumpPage(step.src!.p!)}
                title={t('Go to page')}
              >
                <span>{t('Page {n}', { n: step.src.p })}</span>
              </button>
            )}

            <button type="button" className="board-ctrl-btn" onClick={() => setSpeedIdx((i) => (i + 1) % SPEEDS.length)} title={t('Playback speed')}>
              {speed}×
            </button>
            <button type="button" className={`board-ctrl-btn${voice ? ' on' : ''}`} onClick={() => setVoice((on) => !on)} aria-pressed={voice} aria-label={t('Voice narration')} title={t('Voice narration')}>
              {voice ? <IconVolume size={15} /> : <IconVolumeOff size={15} />}
              <span className="board-voice-label">{voice ? t('Voice on') : t('Voice off')}</span>
            </button>
          </div>
        </div>
      </footer>
      </div>

      {made && createPortal(<VideoReady video={made} onClose={() => setMade(null)} />, document.body)}
      {prints.length > 0 && <div className="board-print">{prints.map((src, i) => <img key={i} src={src} alt="" />)}</div>}
    </div>
  );
}
