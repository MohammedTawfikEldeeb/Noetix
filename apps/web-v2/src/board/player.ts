/** Plays the lesson: keeps the board on the clock of the voice, and waits for the student at a
 * question. It runs outside React, which only hears about what changes the buttons. */
import {
  ASK_VOICE_AT, REACT_TAIL, REACT_VOICE_AT, TURN_SECONDS, WIDE, buildFilm, prepareStep, reactionTo, drawnUpTo, timeBeat, type BoardShape, type Film, type Timeline,
} from './film';
import { paintBoard, type Frame } from './paint';
import { BoardVoice, silentClip, type Clip } from './voice';
import type { BoardMeta, BoardStep, BoardTheme } from './types';

/** `waiting`: for the voice or the next step to load. `question`: for the student to answer. */
export type PlayerStatus = 'waiting' | 'playing' | 'paused' | 'question' | 'ended';
export interface PlayerState {
  status: PlayerStatus;
  step: BoardStep | null;
  index: number;
  /** Steps that can be shown. */
  ready: number;
  /** The question on the board still takes an answer. */
  open: boolean;
}

interface Talk { text: string; clip: Clip | null; started: boolean }
const AHEAD = 3;

export class BoardPlayer {
  readonly voice: BoardVoice;
  film: Film = { steps: [], dir: 'ltr', shape: WIDE };
  private shape: BoardShape = WIDE;
  readonly replies = new Map<string, number | null>();
  state: PlayerState = { status: 'waiting', step: null, index: -1, ready: 0, open: false };

  private meta: BoardMeta | null = null;
  private wanted: BoardStep[] = [];
  private prepared = new Set<BoardStep>();
  private preparing = false;
  private streaming = true;

  private index = -1;
  private from: number | null = null;
  private time = 0;
  private replyTime: number | null = null;
  private timeline: Timeline | null = null;
  private timelineTurns = false;
  private talk: Talk | null = null;
  private playing = true;
  private ended = false;

  private rate = 1;
  private voiceOn = true;
  private theme: BoardTheme = 'white';
  private canvas: HTMLCanvasElement | null = null;
  private dirty = true;
  private raf = 0;
  private timer = 0;
  private last = 0;
  private listeners = new Set<() => void>();

  constructor() {
    this.voice = new BoardVoice(() => this.meta?.language ?? 'en', () => this.meta?.style, () => this.meta?.boardId ?? null, () => this.meta?.voice ?? null);
  }

  // ─────────────────────────── React's side ───────────────────────────

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getState = (): PlayerState => this.state;

  start(): void {
    this.last = performance.now();
    const frame = (now: number) => {
      this.raf = window.requestAnimationFrame(frame);
      this.tick(now);
    };
    this.raf = window.requestAnimationFrame(frame);
    // Frames stop in a tab that cannot be seen; the lesson goes on for someone listening.
    this.timer = window.setInterval(() => { if (performance.now() - this.last > 200) this.tick(performance.now()); }, 250);
  }

  stop(): void {
    window.cancelAnimationFrame(this.raf);
    window.clearInterval(this.timer);
    this.silence();
  }

  attach(canvas: HTMLCanvasElement | null): void { this.canvas = canvas; this.dirty = true; }
  redraw(): void { this.dirty = true; }
  setTheme(theme: BoardTheme): void { this.theme = theme; this.dirty = true; }
  /** Lays the lesson out for another screen, for example when the phone is turned; it goes on from the same moment. */
  setShape(shape: BoardShape): void {
    if (shape.w === this.shape.w && shape.h === this.shape.h) return;
    this.shape = shape;
    this.film = buildFilm(this.film.steps.map(({ step }) => step), this.film.dir, shape);
    const current = this.film.steps[this.index];
    if (current && this.timeline) {
      // The same things are further apart or closer now, so the pen needs other times for them.
      const turns = this.from !== null && this.film.steps[this.from]?.page !== current.page;
      this.timeline = timeBeat(current, this.timeline.speech, turns, this.timelineTurns);
    }
    this.dirty = true;
  }
  setRate(rate: number): void { this.rate = rate; this.talk?.clip?.setRate(rate); }
  setVoice(on: boolean): void { this.voiceOn = on; this.talk?.clip?.setMuted(!on); if (on) this.loadAhead(); }

  /** The steps so far. New ones are added at the end; what plays is not disturbed. */
  setLesson(meta: BoardMeta | null, steps: BoardStep[], streaming: boolean): void {
    if (meta !== this.meta) { this.meta = meta; this.film = { steps: [], dir: meta?.dir ?? 'ltr', shape: this.shape }; this.index = -1; }
    this.wanted = steps;
    this.voice.allow(steps);
    this.streaming = streaming;
    if (!steps.length) { this.reset(); return; }
    void this.prepare();
    this.publish();
  }

  play(): void {
    if (this.ended) { this.goTo(0); return; }
    this.playing = true;
    if (this.talk?.started) this.speak(this.talk); // on from the same word
    this.publish();
  }
  pause(): void {
    this.playing = false;
    this.talk?.clip?.pause();
    this.publish();
  }
  toggle(): void { if (this.playing && !this.ended) this.pause(); else this.play(); }

  next(): void {
    if (this.index + 1 < this.film.steps.length) this.goTo(this.index + 1);
  }
  previous(): void { if (this.index > 0) this.goTo(this.index - 1); }

  goTo(index: number): void {
    const step = this.film.steps[index];
    if (!step) return;
    this.silence();
    this.from = this.index >= 0 && this.index !== index ? this.index : null;
    this.index = index;
    this.time = 0;
    this.replyTime = null;
    this.replies.delete(step.step.id);
    this.timeline = null;
    this.ended = false;
    this.playing = true;
    this.say(step.step.say);
    this.loadAhead();
    this.publish();
  }

  /** The student's answer, or null for "show me". */
  answer(choice: number | null): void {
    const step = this.film.steps[this.index]?.step;
    if (step?.kind !== 'ask' || this.replyTime !== null) return;
    this.silence();
    this.replies.set(step.id, choice);
    this.replyTime = 0;
    this.time = Math.max(this.time, 2);
    this.playing = true;
    const text = reactionTo(step, choice);
    if (text) this.say(text);
    this.publish();
  }

  // ─────────────────────────── getting steps ready ───────────────────────────

  private reset(): void {
    this.silence();
    this.film = { steps: [], dir: this.meta?.dir ?? 'ltr', shape: this.shape };
    this.prepared.clear();
    this.index = -1;
    this.from = null;
    this.ended = false;
    this.playing = true;
    this.dirty = true;
    this.publish();
  }

  private async prepare(): Promise<void> {
    if (this.preparing) return;
    this.preparing = true;
    try {
      for (;;) {
        const step = this.wanted.find((s) => !this.prepared.has(s));
        if (step) {
          await prepareStep(step);
          this.prepared.add(step);
        }
        this.rebuild();
        if (!this.wanted.some((s) => !this.prepared.has(s))) return;
      }
    } finally {
      this.preparing = false;
    }
  }

  private rebuild(): void {
    const steps = this.wanted.filter((step) => this.prepared.has(step));
    const same = steps.length === this.film.steps.length && steps.every((step, i) => this.film.steps[i]!.step === step);
    if (same || !steps.length) return;
    const currentId = this.film.steps[this.index]?.step.id;
    const fromId = this.from === null ? undefined : this.film.steps[this.from]?.step.id;
    this.film = buildFilm(steps, this.meta?.dir ?? 'ltr', this.shape, drawnUpTo(this.film, this.index));
    const find = (id: string | undefined) => (id === undefined ? -1 : this.film.steps.findIndex((s) => s.step.id === id));
    this.index = find(currentId);
    const from = find(fromId);
    this.from = from < 0 ? null : from;
    this.dirty = true;

    if (this.index < 0) { this.goTo(0); return; }
    this.loadAhead();
    this.publish();
  }

  private loadAhead(): void {
    if (!this.voiceOn) return;
    for (const { step } of this.film.steps.slice(this.index + 1, this.index + 1 + AHEAD)) void this.voice.recording(step.say);
  }

  // ─────────────────────────── the voice ───────────────────────────

  private silence(): void {
    this.talk?.clip?.stop();
    this.talk = null;
  }

  private say(text: string): void {
    const talk: Talk = { text, clip: null, started: false };
    this.talk = talk;
    if (!this.voiceOn) { talk.clip = silentClip(text); return; }
    void this.voice.clip(text).catch(() => silentClip(text)).then((clip) => {
      if (this.talk !== talk) { clip.stop(); return; }
      clip.setRate(this.rate);
      clip.setMuted(!this.voiceOn);
      talk.clip = clip;
      this.dirty = true;
      this.publish();
    });
  }

  private speak(talk: Talk): void {
    talk.started = true;
    talk.clip?.play().catch((cause: unknown) => {
      if (this.talk !== talk) return;
      const reason = cause instanceof DOMException ? cause.name : '';
      if (reason === 'AbortError') return; // paused before it began
      // Browsers want a click before sound: the play button gives it.
      if (reason === 'NotAllowedError') { talk.started = false; this.pause(); return; }
      talk.clip = silentClip(talk.text);
    });
  }

  /** Moves a clock on by a frame, following the voice while it speaks. `at`: when the voice starts. */
  private follow(clock: number, at: number, delta: number): number {
    const talk = this.talk;
    let next = clock + delta * this.rate;
    if (!talk?.clip) return talk ? Math.min(next, at) : next; // the voice is still loading
    const { clip } = talk;
    if (next < at) return next;
    if (!talk.started) {
      this.speak(talk);
      return at;
    }
    const end = at + clip.duration;
    if (clip.ended()) return clock < end && !clip.exact ? Math.min(end, clock + delta * this.rate * 3) : Math.max(next, end);
    const spoken = clip.time();
    if (spoken !== null) {
      // The audio clock moves in jumps; the picture glides after it and never goes back.
      const gap = at + spoken - next;
      next = Math.abs(gap) > 0.25 ? at + spoken : next + gap * 0.12;
      return Math.max(clock, Math.min(next, end));
    }
    return clip.exact ? next : Math.min(next, end);
  }

  // ─────────────────────────── the clock ───────────────────────────

  private tick(now: number): void {
    const delta = Math.min(0.5, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const current = this.film.steps[this.index];
    if (current && this.playing && !this.ended) {
      this.dirty = true;
      if (current.step.kind === 'ask') this.tickQuestion(delta);
      else this.tickBeat(delta);
    }
    if (this.dirty && this.canvas && !document.hidden) { this.dirty = false; this.paint(); }
  }

  private turnsTo(index: number): boolean {
    const [a, b] = [this.film.steps[this.index], this.film.steps[index]];
    return Boolean(a && b && a.page !== b.page);
  }

  private tickBeat(delta: number): void {
    const current = this.film.steps[this.index]!;
    const turnsNext = this.turnsTo(this.index + 1);
    const clip = this.talk?.clip;
    if (clip && (!this.timeline || this.timelineTurns !== turnsNext || this.timeline.speech !== clip.duration)) {
      const turns = this.from !== null && this.film.steps[this.from]?.page !== current.page;
      this.timeline = timeBeat(current, clip.duration, turns, turnsNext);
      this.timelineTurns = turnsNext;
    }
    if (!this.timeline) {
      // Turn the page while the voice loads, but write nothing yet.
      const turns = this.from !== null && this.film.steps[this.from]?.page !== current.page;
      this.time = Math.min(this.time + delta, turns ? TURN_SECONDS : 0.05);
      return;
    }
    // The timeline may have come in after the page turned; the clock simply goes on from there.
    this.time = this.follow(this.time, this.timeline.voiceAt, delta);
    if (this.time >= this.timeline.end) this.advance();
  }

  private tickQuestion(delta: number): void {
    if (this.replyTime === null) {
      this.time = this.follow(this.time, ASK_VOICE_AT, delta);
      const clip = this.talk?.clip;
      if (clip && this.time >= ASK_VOICE_AT + clip.duration) {
        this.silence();
        const step = this.film.steps[this.index]!.step;
        if (this.voiceOn && step.kind === 'ask') void this.voice.recording(reactionTo(step, step.answer));
        this.publish();
      } else if (!this.talk && this.time > 2) {
        this.time = 2; // asked: nothing moves until the student answers
      }
      return;
    }
    this.replyTime = this.follow(this.replyTime, REACT_VOICE_AT, delta);
    if (!this.talk?.clip && this.talk) return;
    if (this.replyTime >= REACT_VOICE_AT + (this.talk?.clip?.duration ?? 0.8) + REACT_TAIL) this.advance();
  }

  private advance(): void {
    const { steps } = this.film;
    if (steps[this.index + 1]) { this.goTo(this.index + 1); return; }
    if (this.streaming || this.wanted.length > steps.length) { this.publish(); return; }
    this.ended = true;
    this.playing = false;
    this.publish();
  }

  // ─────────────────────────── the picture ───────────────────────────

  frame(): Frame | null {
    const step = this.film.steps[this.index]?.step;
    if (!step) return null;
    return {
      index: this.index, time: this.time, timeline: this.timeline, from: this.from, pen: true,
      ...(this.replyTime !== null ? { reply: { choice: this.replies.get(step.id) ?? null, time: this.replyTime } } : {}),
    };
  }

  private paint(): void {
    const ctx = this.canvas?.getContext('2d');
    if (!ctx || !this.canvas) return;
    const scale = this.canvas.width / this.film.shape.w;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    paintBoard(ctx, this.film, this.frame(), this.theme, this.replies);
  }

  private publish(): void {
    const step = this.film.steps[this.index]?.step ?? null;
    const open = step?.kind === 'ask' && this.replyTime === null;
    const starved = Boolean(step && this.timeline && this.time >= this.timeline.end);
    const status: PlayerStatus =
      !step ? 'waiting'
        : this.ended ? 'ended'
          : !this.playing ? 'paused'
            : open && !this.talk ? 'question'
              : (this.talk && !this.talk.clip) || starved ? 'waiting' : 'playing';
    const next: PlayerState = { status, step, index: this.index, ready: this.film.steps.length, open };
    const now = this.state;
    if (now.status === next.status && now.step === next.step && now.index === next.index && now.ready === next.ready && now.open === next.open) return;
    this.state = next;
    for (const listener of this.listeners) listener();
  }
}
