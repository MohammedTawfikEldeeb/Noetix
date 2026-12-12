/** A short lesson that plays on the whiteboard page before the student has made one: drawn by the
 * same player and painter as a real lesson, as the video and as the reel at the same moment. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getLocale, t } from '../i18n';
import { IconDownload, IconPause, IconPlay, IconVolume, IconVolumeOff, IconX } from '../components/icons';
import { useTheme } from '../lib/theme';
import { AnswerButtons } from './WhiteboardCanvas';
import { TALL, WIDE, buildFilm, reactionTo, timeBeat, type Film, type Timeline } from './film';
import { finishedPages, paintBoard, type Frame } from './paint';
import { BoardPlayer } from './player';
import { readBoardMeta, readBoardStep, type BoardMeta, type BoardStep, type BoardTheme } from './types';

const HIDDEN_KEY = 'noetix.v2.boardExample';
/** Nobody has to answer an example: after this long it shows the answer itself. */
const ANSWER_AFTER_MS = 7000;
const AGAIN_AFTER_MS = 4000;

interface Example { meta: BoardMeta; steps: BoardStep[]; recordings: Map<string, string> }

async function loadExample(): Promise<Example> {
  const lang = getLocale() === 'ar' ? 'ar' : 'en';
  const raw = (lang === 'ar' ? await import('./sample/ar.json') : await import('./sample/en.json')).default;
  const steps = raw.steps.map(readBoardStep).filter((s): s is BoardStep => s !== null);
  // Recorded by apps/backend/scripts/make_board_sample.py.
  const recordings = new Map<string, string>();
  for (const step of steps) {
    const file = (name: string) => `/samples/board/${lang}/${name}.mp3`;
    recordings.set(step.say, file(step.id));
    if (step.kind !== 'ask') continue;
    recordings.set(reactionTo(step, step.answer), file(`${step.id}-right`));
    recordings.set(reactionTo(step, step.answer === 0 ? 1 : 0), file(`${step.id}-wrong`));
    recordings.set(reactionTo(step, null), file(`${step.id}-why`));
  }
  return { meta: readBoardMeta({ title: raw.title, dir: raw.dir, language: lang === 'ar' ? 'ar-EG' : 'en' }), steps, recordings };
}

/** The same moment of the same lesson, laid out upright. */
class ReelMirror {
  private film: Film | null = null;
  private timeline: Timeline | null = null;
  private timed = '';

  paint(canvas: HTMLCanvasElement, player: BoardPlayer, frame: Frame | null, theme: BoardTheme): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const wide = player.film;
    if (this.film?.steps.length !== wide.steps.length) {
      this.film = buildFilm(wide.steps.map(({ step }) => step), wide.dir, TALL);
      this.timed = '';
    }
    const scale = canvas.width / TALL.w;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    paintBoard(ctx, this.film!, frame && { ...frame, timeline: this.timelineOf(frame) }, theme, player.replies);
  }

  /** Upright, the same things are further apart or closer, so the pen needs other times for them. */
  private timelineOf(frame: Frame): Timeline | null {
    if (!frame.timeline) return null;
    const { steps } = this.film!;
    const key = `${frame.index}:${frame.from}:${frame.timeline.speech}`;
    if (key !== this.timed) {
      const step = steps[frame.index]!;
      const next = steps[frame.index + 1];
      this.timeline = timeBeat(step, frame.timeline.speech, frame.from !== null && steps[frame.from]?.page !== step.page, Boolean(next && next.page !== step.page));
      this.timed = key;
    }
    return this.timeline;
  }
}

function isHidden(): boolean {
  try { return localStorage.getItem(HIDDEN_KEY) === 'off'; } catch { return false; }
}

export function BoardExample() {
  const [hidden, setHidden] = useState(isHidden);
  const show = (on: boolean) => {
    setHidden(!on);
    try { localStorage.setItem(HIDDEN_KEY, on ? 'on' : 'off'); } catch { /* it is only hidden this time */ }
  };
  if (hidden) {
    return <button type="button" className="btn sm ex-open" onClick={() => show(true)}><IconPlay size={14} />{t('See an example lesson')}</button>;
  }
  return <Showcase onHide={() => show(false)} />;
}

function Showcase({ onHide }: { onHide: () => void }) {
  const [player] = useState(() => new BoardPlayer());
  const { status, step, index, ready, open } = useSyncExternalStore(player.subscribe, player.getState);
  const [, , dark] = useTheme();
  const theme: BoardTheme = dark ? 'chalk' : 'white';
  const [example, setExample] = useState<Example | null>(null);
  const [voice, setVoice] = useState(false);
  const [still] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [started, setStarted] = useState(!still);

  const rootRef = useRef<HTMLElement>(null);
  const wideRef = useRef<HTMLCanvasElement>(null);
  const tallRef = useRef<HTMLCanvasElement>(null);
  /** Stopped by the student, not by scrolling away: it stays stopped. */
  const stopped = useRef(still);
  const themeRef = useRef(theme);
  themeRef.current = theme;

  useEffect(() => {
    let live = true;
    void loadExample().then((found) => { if (live) setExample(found); }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!example) return;
    player.voice.useFiles(example.recordings);
    player.setVoice(false); // it starts by itself, so it starts without a sound
    player.setLesson(example.meta, example.steps, false);
    player.start();
    return () => { player.stop(); player.voice.dispose(); };
  }, [player, example]);

  // Both pictures come from one clock.
  useEffect(() => {
    const mirror = new ReelMirror();
    let raf = 0;
    let painted = '';
    const loop = () => {
      raf = window.requestAnimationFrame(loop);
      const [wide, tall] = [wideRef.current, tallRef.current];
      if (!wide || !tall || !player.film.steps.length) return;
      const resting = !started;
      const frame = resting ? finishedPages(player.film)[0] ?? null : player.frame();
      const key = [themeRef.current, wide.width, tall.width, player.film.steps.length, resting, frame?.index, frame?.time, frame?.timeline?.speech, frame?.reply?.time].join();
      if (key === painted) return;
      painted = key;
      const ctx = wide.getContext('2d')!;
      const scale = wide.width / WIDE.w;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      paintBoard(ctx, player.film, frame, themeRef.current, player.replies);
      mirror.paint(tall, player, frame, themeRef.current);
    };
    raf = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(raf);
  }, [player, started]);

  useEffect(() => {
    const canvases = [[wideRef.current, WIDE], [tallRef.current, TALL]] as const;
    const fit = () => {
      for (const [canvas, shape] of canvases) {
        if (!canvas) continue;
        const width = Math.round(canvas.clientWidth * Math.min(2, Math.max(1, window.devicePixelRatio || 1)));
        if (!width || canvas.width === width) continue;
        canvas.width = width;
        canvas.height = Math.round((width * shape.h) / shape.w);
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    for (const [canvas] of canvases) if (canvas) observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  // It plays only while it can be seen.
  useEffect(() => {
    if (!rootRef.current || !ready) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry!.isIntersecting) player.pause();
      else if (!stopped.current && player.state.status === 'paused') player.play();
    }, { threshold: 0.25 });
    observer.observe(rootRef.current);
    if (stopped.current) player.pause();
    return () => observer.disconnect();
  }, [player, ready]);

  useEffect(() => {
    if (status !== 'question') return;
    const timer = window.setTimeout(() => player.answer(null), ANSWER_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [player, status]);
  useEffect(() => {
    if (status !== 'ended' || voice) return; // heard once, it does not start talking again
    const timer = window.setTimeout(() => player.goTo(0), AGAIN_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [player, status, voice]);

  const playing = status !== 'paused' && status !== 'ended';
  const goTo = (at: number) => { stopped.current = false; setStarted(true); player.goTo(at); };
  const toggle = () => {
    stopped.current = playing;
    if (playing) player.pause();
    else { setStarted(true); player.play(); }
  };
  const listen = () => {
    player.setVoice(!voice);
    setVoice(!voice);
    if (!voice) goTo(0); // from the start, or it would begin in the middle of a sentence
  };

  const steps = example?.steps ?? [];
  const askAt = steps.findIndex((s) => s.kind === 'ask');
  const card = open && step?.kind === 'ask' ? player.film.steps[index]?.card : undefined;
  const parts = [
    { at: 0, title: t('It draws while it explains'), hint: t('Sketches, arrows and a voice, one idea at a time') },
    { at: askAt, title: t('It stops and asks you'), hint: t('Quick questions, answered right on the board') },
    { at: askAt + 1, title: t('It sums it all up'), hint: t('The key points and formulas on one page') },
  ];
  const now = index < 0 ? -1 : index < askAt ? 0 : index === askAt ? 1 : 2;

  return (
    <section ref={rootRef} className="ex" data-board-theme={theme} aria-label={t('Example lesson')}>
      <header className="ex-head">
        <span className="ex-tag">{t('Example')}</span>
        <b>{t('This is what you’ll get')}</b>
        <button type="button" className="icon-btn" onClick={onHide} aria-label={t('Hide the example')} title={t('Hide the example')}><IconX size={15} /></button>
      </header>
      <div className="ex-body">
        <figure className="ex-wide">
          <div className="ex-screen">
            <canvas ref={wideRef} role="img" aria-label={example?.meta.title ?? t('Example lesson')} onClick={() => { if (!open) toggle(); }} />
            {card && step?.kind === 'ask' && (
              <AnswerButtons card={card} shape={WIDE} question={step.question} options={step.options} onAnswer={(choice) => { stopped.current = false; player.answer(choice); }} />
            )}
          </div>
        </figure>
        <figure className="ex-tall">
          <div className="ex-screen"><canvas ref={tallRef} aria-hidden="true" /></div>
        </figure>
        <div className="ex-side">
          <ol className="ex-parts">
            {parts.map((part, i) => (
              <li key={part.title}>
                <button type="button" className={i === now ? 'on' : ''} aria-current={i === now ? 'step' : undefined} disabled={!ready} onClick={() => goTo(part.at)}>
                  <b>{part.title}</b>
                  <small>{part.hint}</small>
                </button>
              </li>
            ))}
          </ol>
          <p className="ex-files"><IconDownload size={15} /><span>{t('Download it as a video, a reel or a PDF')}</span></p>
        </div>
      </div>
      <footer className="ex-foot">
        <button type="button" className="btn primary sm" disabled={!ready} onClick={listen} aria-pressed={voice}>
          {voice ? <IconVolumeOff size={15} /> : <IconVolume size={15} />}
          {voice ? t('Turn the voice off') : t('Play with the voice')}
        </button>
        <button type="button" className="btn sm" disabled={!ready} onClick={toggle}>
          {playing ? <IconPause size={14} /> : <IconPlay size={14} />}
          {playing ? t('Pause') : status === 'ended' ? t('Play again') : t('Play')}
        </button>
      </footer>
    </section>
  );
}
