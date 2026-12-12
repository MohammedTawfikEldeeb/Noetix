/** The lesson as a video file: the same film and the same painter as on the screen, frame by frame. */
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { t } from '../i18n';
import { ASK_VOICE_AT, REACT_TAIL, REACT_VOICE_AT, TALL, WIDE, buildFilm, guessSpeech, reactionTo, timeBeat, type Film } from './film';
import { isMoving, paintBoard, type Frame } from './paint';
import type { BoardMeta, BoardTheme } from './types';
import type { BoardVoice } from './voice';

/** `video`: 16:9, as on the screen. `reel`: 9:16, laid out again for a phone held upright. */
export type VideoFormat = 'video' | 'reel';

export interface VideoExportProgress {
  phase: 'audio' | 'render' | 'mux';
  percent: number;
  current?: number;
  total?: number;
}

const SAMPLE_RATE = 48000;
const THINK_SECONDS = 3.5;
const END_SECONDS = 1.2;
/** A picture that does not change is kept for up to this long instead of being encoded again. */
const HOLD_SECONDS = 0.1;

/** Best first; the first one this computer can encode is used. A reel has the two sides swapped. */
const FORMATS = [
  { width: 1920, height: 1080, fps: 60, bitrate: 9_000_000, codecs: ['avc1.64002a', 'avc1.4d002a'] },
  { width: 1920, height: 1080, fps: 30, bitrate: 6_000_000, codecs: ['avc1.640028', 'avc1.4d0028', 'avc1.42e028'] },
  { width: 1280, height: 720, fps: 30, bitrate: 3_500_000, codecs: ['avc1.64001f', 'avc1.4d001f', 'avc1.42001f'] },
] as const;

interface Shot { start: number; end: number; frame: (seconds: number) => Frame }
interface Reel { shots: Shot[]; pcm: Float32Array<ArrayBuffer>; seconds: number }
type Report = ((progress: VideoExportProgress) => void) | undefined;

const aborted = () => new DOMException('Video export aborted', 'AbortError');
const check = (signal: AbortSignal | undefined) => { if (signal?.aborted) throw aborted(); };
const failure = () => new Error(t('Could not export video right now.'));

function fileName(title: string | undefined, ext: string): string {
  const clean = (title ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `${clean || 'Noetix whiteboard'}.${ext}`;
}

/** Lets the page breathe, also when its tab is not in front (timers are held back there). */
const breathe = () => new Promise<void>((resolve) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); resolve(); };
  port2.postMessage(null);
});

// ─────────────────────────── the reel: what is shown and heard when ───────────────────────────

async function buildReel(film: Film, voice: BoardVoice, signal: AbortSignal | undefined, report: Report): Promise<Reel> {
  const steps = film.steps;
  const texts = [...new Set(steps.flatMap(({ step }) => (step.kind === 'ask' ? [step.say, reactionTo(step, null)] : [step.say])).filter(Boolean))];
  const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const sounds = new Map<string, Float32Array | null>();
  let loaded = 0;
  const load = async (): Promise<void> => {
    for (let text = texts.shift(); text !== undefined; text = texts.shift()) {
      check(signal);
      const blob = await voice.recording(text);
      let sound: Float32Array | null = null;
      try {
        // Decoded at the rate of the context, so it needs no conversion.
        if (blob) sound = (await decoder.decodeAudioData(await blob.arrayBuffer())).getChannelData(0);
      } catch { /* shown without a voice */ }
      sounds.set(text, sound);
      loaded += 1;
      report?.({ phase: 'audio', percent: Math.round((loaded / count) * 100), current: loaded, total: count });
    }
  };
  const count = texts.length;
  await Promise.all([load(), load(), load()]);
  check(signal);

  const lengthOf = (text: string) => { const sound = sounds.get(text); return sound ? sound.length / SAMPLE_RATE : guessSpeech(text); };
  const heard: { text: string; at: number }[] = [];
  const shots: Shot[] = [];
  let now = 0;
  steps.forEach((film, index) => {
    const { step } = film;
    const start = now;
    const from = index ? index - 1 : null;
    const turns = index > 0 && steps[index - 1]!.page !== film.page;
    const nextPage = steps[index + 1]?.page;
    if (step.kind === 'beat') {
      const timeline = timeBeat(film, lengthOf(step.say), turns, nextPage !== undefined && nextPage !== film.page);
      heard.push({ text: step.say, at: start + timeline.voiceAt });
      now += timeline.end;
      shots.push({ start, end: now, frame: (seconds) => ({ index, time: seconds - start, timeline, from, pen: true }) });
      return;
    }
    // Nobody answers a video: it leaves a moment to think, then shows the answer.
    const reaction = reactionTo(step, null);
    const asked = Math.max(2, ASK_VOICE_AT + lengthOf(step.say));
    const shown = asked + THINK_SECONDS;
    heard.push({ text: step.say, at: start + ASK_VOICE_AT });
    if (reaction) heard.push({ text: reaction, at: start + shown + REACT_VOICE_AT });
    now += shown + REACT_VOICE_AT + (reaction ? lengthOf(reaction) : 1) + REACT_TAIL;
    shots.push({
      start, end: now,
      frame: (seconds) => {
        const time = seconds - start;
        return {
          index, time, timeline: null, from, pen: false,
          ...(time >= shown ? { reply: { choice: null, time: time - shown } } : time >= asked ? { countdown: (shown - time) / THINK_SECONDS } : {}),
        };
      },
    });
  });

  const seconds = now + END_SECONDS;
  const pcm = new Float32Array(Math.ceil(seconds * SAMPLE_RATE));
  for (const { text, at } of heard) {
    const sound = sounds.get(text);
    if (sound) pcm.set(sound, Math.round(at * SAMPLE_RATE));
  }
  return { shots, pcm, seconds };
}

function frameFinder(reel: Reel): (seconds: number) => Frame {
  let shot = 0;
  return (seconds) => {
    while (shot < reel.shots.length - 1 && seconds >= reel.shots[shot]!.end) shot += 1;
    return reel.shots[shot]!.frame(seconds);
  };
}

function paintFrame(ctx: CanvasRenderingContext2D, film: Film, frame: Frame, theme: BoardTheme): void {
  const scale = ctx.canvas.width / film.shape.w;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  paintBoard(ctx, film, frame, theme);
}

function makeCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw failure();
  return { canvas, ctx };
}

// ─────────────────────────── MP4, faster than real time ───────────────────────────

const AUDIO: AudioEncoderConfig = { codec: 'mp4a.40.2', numberOfChannels: 1, sampleRate: SAMPLE_RATE, bitrate: 128_000 };

async function videoConfig(upright: boolean): Promise<VideoEncoderConfig & { framerate: number } | null> {
  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') return null;
  if (!(await AudioEncoder.isConfigSupported(AUDIO)).supported) return null;
  for (const { width: long, height: short, fps, bitrate, codecs } of FORMATS) {
    const [width, height] = upright ? [short, long] : [long, short];
    for (const codec of codecs) {
      const config = { codec, width, height, bitrate, framerate: fps, avc: { format: 'avc' as const } };
      if ((await VideoEncoder.isConfigSupported(config).catch(() => null))?.supported) return config;
    }
  }
  return null;
}

/** Waits until an encoder has caught up. */
async function drain(encoder: VideoEncoder | AudioEncoder, limit: number): Promise<void> {
  while (encoder.state === 'configured' && encoder.encodeQueueSize > limit) {
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 200);
      encoder.addEventListener('dequeue', () => { window.clearTimeout(timer); resolve(); }, { once: true });
    });
  }
}

async function encodeMp4(config: VideoEncoderConfig & { framerate: number }, reel: Reel, film: Film, theme: BoardTheme, signal: AbortSignal | undefined, report: Report): Promise<Blob> {
  const { width, height, framerate: fps } = config;
  const { canvas, ctx } = makeCanvas(width, height);
  const frameAt = frameFinder(reel);
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: 'avc', width, height, frameRate: fps },
    audio: { codec: 'aac', numberOfChannels: 1, sampleRate: SAMPLE_RATE },
    fastStart: 'in-memory',
  });
  let broken: Error | null = null;
  const error = (cause: DOMException) => { broken ??= cause; };
  const video = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error });
  // Safari describes its AAC in a form that makes the sound of the file silent (bugs.webkit.org/302253).
  // The muxer writes the right description for AUDIO itself when it is given none.
  const audio = new AudioEncoder({ output: (chunk) => muxer.addAudioChunk(chunk), error });
  const guard = () => { check(signal); if (broken) throw broken; };

  try {
    video.configure(config);
    audio.configure(AUDIO);
    const block = 4800;
    for (let offset = 0; offset < reel.pcm.length; offset += block) {
      guard();
      const data = reel.pcm.slice(offset, offset + block);
      const sound = new AudioData({ format: 'f32-planar', sampleRate: SAMPLE_RATE, numberOfFrames: data.length, numberOfChannels: 1, timestamp: Math.round((offset / SAMPLE_RATE) * 1e6), data });
      audio.encode(sound);
      sound.close();
      await drain(audio, 40);
    }
    const frames = Math.ceil(reel.seconds * fps);
    let rested = performance.now();
    const stamp = (i: number) => Math.round((i * 1e6) / fps);
    const longest = Math.round(HOLD_SECONDS * fps);
    let lastKey = -Infinity;
    for (let i = 0; i < frames;) {
      guard();
      const shown = frameAt(i / fps);
      let next = i + 1;
      if (!isMoving(film, shown)) {
        while (next < frames && next - i < longest) {
          const later = frameAt(next / fps);
          if (later.index !== shown.index || isMoving(film, later)) break;
          next += 1;
        }
      }
      paintFrame(ctx, film, shown, theme);
      const frame = new VideoFrame(canvas, { timestamp: stamp(i), duration: stamp(next) - stamp(i) });
      const keyFrame = i - lastKey >= fps * 2;
      if (keyFrame) lastKey = i;
      video.encode(frame, { keyFrame });
      frame.close();
      i = next;
      await drain(video, 6);
      if (performance.now() - rested > 40) {
        report?.({ phase: 'render', percent: Math.round((i / frames) * 100) });
        await breathe();
        rested = performance.now();
      }
    }
    report?.({ phase: 'mux', percent: 100 });
    await Promise.all([video.flush(), audio.flush()]);
    guard();
    muxer.finalize();
    return new Blob([target.buffer], { type: 'video/mp4' });
  } finally {
    if (video.state !== 'closed') video.close();
    if (audio.state !== 'closed') audio.close();
  }
}

// ─────────────────────────── recorded as it plays, where there is no MP4 encoder ───────────────────────────

/** MP4 first: an iPhone does not play WebM. */
const RECORDINGS = ['video/mp4;codecs=avc1.42e028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

async function recordPlaying(audio: AudioContext, reel: Reel, film: Film, theme: BoardTheme, signal: AbortSignal | undefined, report: Report): Promise<Blob> {
  if (typeof MediaRecorder === 'undefined') throw failure();
  const { canvas, ctx } = film.shape === TALL ? makeCanvas(1080, 1920) : makeCanvas(1920, 1080);
  const frameAt = frameFinder(reel);
  const paint = (seconds: number) => paintFrame(ctx, film, frameAt(seconds), theme);
  paint(0);
  const speaker = audio.createMediaStreamDestination();
  const buffer = audio.createBuffer(1, reel.pcm.length, SAMPLE_RATE);
  buffer.copyToChannel(reel.pcm, 0);
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.connect(speaker);
  const stream = canvas.captureStream(60);
  for (const track of speaker.stream.getAudioTracks()) stream.addTrack(track);
  const mimeType = RECORDINGS.find((type) => MediaRecorder.isTypeSupported(type));
  const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: 8_000_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  const saved = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(failure());
  });
  saved.catch(() => undefined);
  try {
    await audio.resume();
    recorder.start(500);
    const begin = audio.currentTime;
    source.start(begin);
    await new Promise<void>((resolve, reject) => {
      const loop = () => {
        if (signal?.aborted) { reject(aborted()); return; }
        const seconds = audio.currentTime - begin;
        if (seconds >= reel.seconds) { resolve(); return; }
        paint(Math.max(0, seconds));
        report?.({ phase: 'render', percent: Math.min(99, Math.round((seconds / reel.seconds) * 100)) });
        window.requestAnimationFrame(loop);
      };
      loop();
    });
    recorder.stop();
    await saved;
    return new Blob(chunks, { type: (recorder.mimeType || mimeType || 'video/webm').split(';')[0]! });
  } finally {
    if (recorder.state !== 'inactive') recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
  }
}

export async function exportWhiteboardVideo(opts: {
  film: Film;
  format: VideoFormat;
  meta: BoardMeta | null;
  theme: BoardTheme;
  voice: BoardVoice;
  signal?: AbortSignal;
  onProgress?: (progress: VideoExportProgress) => void;
}): Promise<{ blob: Blob; filename: string }> {
  const { theme, signal, onProgress } = opts;
  const reelFormat = opts.format === 'reel';
  const shape = reelFormat ? TALL : WIDE;
  const film = opts.film.shape === shape ? opts.film : buildFilm(opts.film.steps.map(({ step }) => step), opts.film.dir, shape);
  if (!film.steps.length) throw failure();
  const name = (ext: string) => fileName(opts.meta?.title, reelFormat ? `reel.${ext}` : ext);
  // Phones start sound only right after a tap, so this one is started now, before anything is waited for.
  const speaker = typeof AudioEncoder === 'undefined' ? new AudioContext({ sampleRate: SAMPLE_RATE }) : null;
  void speaker?.resume().catch(() => undefined);
  const reel = await buildReel(film, opts.voice, signal, onProgress);
  const config = await videoConfig(reelFormat);
  if (config) {
    try {
      return { blob: await encodeMp4(config, reel, film, theme, signal, onProgress), filename: name('mp4') };
    } catch (cause) {
      if (signal?.aborted) throw aborted();
      console.warn('MP4 encoding failed, recording it instead', cause);
    }
  }
  const audio = speaker ?? new AudioContext({ sampleRate: SAMPLE_RATE });
  try {
    const blob = await recordPlaying(audio, reel, film, theme, signal, onProgress);
    return { blob, filename: name(blob.type === 'video/mp4' ? 'mp4' : 'webm') };
  } finally {
    void audio.close().catch(() => undefined);
  }
}
