/** The lesson as a video file: the same film and the same painter as on the screen, frame by frame. */
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { t } from '../i18n';
import { ASK_VOICE_AT, REACT_TAIL, REACT_VOICE_AT, TALL, WIDE, buildFilm, guessSpeech, reactionTo, timeBeat, type Film } from './film';
import { isMoving, paintBoard, type Frame } from './paint';
import type { AacPacket } from './softAac';
import type { BoardMeta, BoardTheme } from './types';
import type { BoardVoice } from './voice';

/** `video`: 16:9, as on the screen. `reel`: 9:16, laid out again for a phone held upright. */
export type VideoFormat = 'video' | 'reel';

export interface VideoExportProgress {
  /** `tap`: it waits for a tap on the page, without which a phone plays no sound. */
  phase: 'audio' | 'render' | 'mux' | 'tap';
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
/** `voiced`: how many of the `parts` that are spoken have a voice in it. `decoded`: by the browser (b) or the page (p). */
interface Voiced { voiced: number; parts: number; decoded: string }
interface Reel extends Voiced { shots: Shot[]; pcm: Float32Array<ArrayBuffer>; seconds: number }
export interface ExportedVideo { blob: Blob; filename: string; sound: { voiced: number; parts: number; way: string } }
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

/** An answer within this time, or a failure: a phone may leave a question open for good. */
const within = <T,>(job: Promise<T>, ms: number): Promise<T> => {
  let timer = 0;
  const late = new Promise<never>((_, reject) => { timer = window.setTimeout(() => reject(new Error('no answer')), ms); });
  return Promise.race([job, late]).finally(() => window.clearTimeout(timer));
};
const audible = (sound: Float32Array) => {
  for (let i = 0; i < sound.length; i += 7) if (Math.abs(sound[i]!) > 0.004) return true;
  return false;
};

/** A recording as samples. Where the browser fails at it, or gives silence, the page reads it itself. */
async function samplesOf(blob: Blob, decoder: OfflineAudioContext): Promise<{ sound: Float32Array; by: 'b' | 'p' }> {
  try {
    // Decoded at the rate of the context, so it needs no conversion.
    const sound = (await within(decoder.decodeAudioData(await blob.arrayBuffer()), 8000)).getChannelData(0);
    if (audible(sound)) return { sound, by: 'b' };
  } catch (cause) {
    console.warn('The browser could not read a recording', cause);
  }
  const { decodeMp3 } = await import('./softMp3');
  return { sound: await decodeMp3(await blob.arrayBuffer(), SAMPLE_RATE), by: 'p' };
}

// ─────────────────────────── the reel: what is shown and heard when ───────────────────────────

async function buildReel(film: Film, voice: BoardVoice, signal: AbortSignal | undefined, report: Report): Promise<Reel> {
  const steps = film.steps;
  const texts = [...new Set(steps.flatMap(({ step }) => (step.kind === 'ask' ? [step.say, reactionTo(step, null)] : [step.say])).filter(Boolean))];
  const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const sounds = new Map<string, Float32Array | null>();
  let loaded = 0;
  let voiced = 0;
  const ways = new Set<string>();
  const load = async (): Promise<void> => {
    for (let text = texts.shift(); text !== undefined; text = texts.shift()) {
      check(signal);
      const blob = await voice.recording(text);
      let sound: Float32Array | null = null;
      if (blob) {
        try {
          const read = await samplesOf(blob, decoder);
          sound = read.sound;
          voiced += 1;
          ways.add(read.by);
        } catch (cause) {
          console.warn('A part of the lesson has no voice', cause);
          ways.add('x');
        }
      }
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
  return { shots, pcm, seconds, voiced, parts: count, decoded: [...ways].sort().join('') || '-' };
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

/** Safari is slow to say what it can do, or never says. Then it is tried: an encoder that stops is given up on anyway. */
const asked = <T,>(question: Promise<T>, unanswered: T): Promise<T> =>
  Promise.race([question, new Promise<T>((resolve) => { window.setTimeout(resolve, 1000, unanswered); })]);

/** Whether the sound is left to the browser. Not to Safari, which is what every browser on an iPhone is. */
async function encodesSound(): Promise<boolean> {
  if (typeof AudioEncoder === 'undefined' || navigator.vendor.startsWith('Apple') || /iPhone|iPad|iPod/.test(navigator.userAgent)) return false;
  return asked(AudioEncoder.isConfigSupported(AUDIO).then(({ supported }) => Boolean(supported), () => false), false);
}

/** The share of the progress that the sound takes when the page encodes it. */
const SOUND_PERCENT = 15;

async function ownSound(reel: Reel, signal: AbortSignal | undefined, report: Report): Promise<AacPacket[]> {
  const { encodeAac } = await import('./softAac');
  let last = performance.now();
  let timer = 0;
  const alive = (done: number) => {
    check(signal);
    last = performance.now();
    report?.({ phase: 'render', percent: Math.round(done * SOUND_PERCENT) });
  };
  const stalled = new Promise<never>((_, reject) => {
    timer = window.setInterval(() => {
      if (signal?.aborted) reject(aborted());
      else if (performance.now() - last > 15_000) reject(new Error('sound encoder stalled'));
    }, 250);
  });
  try {
    return await Promise.race([encodeAac(reel.pcm, SAMPLE_RATE, AUDIO.bitrate!, alive), stalled]);
  } finally {
    window.clearInterval(timer);
  }
}

type Mp4Config = VideoEncoderConfig & { framerate: number };

/** What this device says it can encode, best first. It may still fail at one of them, so the others are kept. */
async function videoConfigs(upright: boolean): Promise<Mp4Config[]> {
  if (typeof VideoEncoder === 'undefined') return [];
  // A phone would take twice as long and twice the memory for a smoothness nobody sees on it.
  const phone = window.matchMedia('(pointer: coarse)').matches;
  const found: Mp4Config[] = [];
  for (const { width: long, height: short, fps, bitrate, codecs } of FORMATS) {
    if (phone && fps > 30) continue;
    const [width, height] = upright ? [short, long] : [long, short];
    for (const codec of codecs) {
      const config = { codec, width, height, bitrate, framerate: fps, avc: { format: 'avc' as const } };
      if (!(await asked(VideoEncoder.isConfigSupported(config).then(({ supported }) => Boolean(supported), () => false), true))) continue;
      found.push(config);
      break;
    }
  }
  return found;
}

const WAIT_MS = 200;
/** An encoder that gives no sign of life for this many waits has stopped (phones do that without an error). */
const STALLED_WAITS = 40;

/** Waits until an encoder has caught up. `made`: how much has come out of the encoders so far. */
async function drain(encoder: VideoEncoder, limit: number, made: () => number): Promise<void> {
  let idle = 0;
  let last = -1;
  while (encoder.state === 'configured' && encoder.encodeQueueSize > limit) {
    const now = made() * 1000 - encoder.encodeQueueSize;
    idle = now === last ? idle + 1 : 0;
    last = now;
    if (idle > STALLED_WAITS) throw new Error('encoder stalled');
    await new Promise<void>((resolve) => {
      const done = () => { window.clearTimeout(timer); encoder.removeEventListener('dequeue', done); resolve(); };
      const timer = window.setTimeout(done, WAIT_MS);
      encoder.addEventListener('dequeue', done);
    });
  }
}

/** Gets the last of it out of the encoders. */
async function finish(encoders: (VideoEncoder | AudioEncoder)[], made: () => number): Promise<void> {
  let timer = 0;
  const stalled = new Promise<never>((_, reject) => {
    let idle = 0;
    let last = -1;
    timer = window.setInterval(() => {
      const now = made();
      idle = now === last ? idle + 1 : 0;
      last = now;
      if (idle > STALLED_WAITS) reject(new Error('encoder stalled'));
    }, WAIT_MS);
  });
  try {
    await Promise.race([Promise.all(encoders.map((encoder) => encoder.flush())), stalled]);
  } finally {
    window.clearInterval(timer);
  }
}

/** `sound`: the sound, encoded already; without it the browser does that too. */
async function encodeMp4(config: Mp4Config, sound: AacPacket[] | null, reel: Reel, film: Film, theme: BoardTheme, signal: AbortSignal | undefined, report: Report): Promise<Blob> {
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
  let chunks = 0;
  const made = () => chunks;
  const video = new VideoEncoder({ output: (chunk, meta) => { chunks += 1; muxer.addVideoChunk(chunk, meta); }, error });
  // The muxer writes the description of AUDIO itself.
  const audio = sound ? null : new AudioEncoder({ output: (chunk) => { chunks += 1; muxer.addAudioChunk(chunk); }, error });
  const guard = () => { check(signal); if (broken) throw broken; };

  report?.({ phase: 'render', percent: 0 });
  try {
    video.configure(config);
    audio?.configure(AUDIO);
    for (const { data, timestamp, duration } of sound ?? []) muxer.addAudioChunkRaw(data, 'key', timestamp, duration);
    // The sound goes in a little ahead of the picture, and is not waited for: it is small, and a phone may hold it back.
    const block = 4800;
    let heard = 0;
    const speak = (until: number) => {
      while (audio && heard < reel.pcm.length && heard < until * SAMPLE_RATE) {
        guard();
        const data = reel.pcm.slice(heard, heard + block);
        const piece = new AudioData({ format: 'f32-planar', sampleRate: SAMPLE_RATE, numberOfFrames: data.length, numberOfChannels: 1, timestamp: Math.round((heard / SAMPLE_RATE) * 1e6), data });
        audio.encode(piece);
        piece.close();
        heard += block;
      }
    };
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
      speak(i / fps + 2);
      paintFrame(ctx, film, shown, theme);
      const frame = new VideoFrame(canvas, { timestamp: stamp(i), duration: stamp(next) - stamp(i) });
      const keyFrame = i - lastKey >= fps * 2;
      if (keyFrame) lastKey = i;
      video.encode(frame, { keyFrame });
      frame.close();
      i = next;
      await drain(video, 6, made);
      if (performance.now() - rested > 40) {
        report?.({ phase: 'render', percent: Math.round((i / frames) * 100) });
        await breathe();
        rested = performance.now();
      }
    }
    report?.({ phase: 'mux', percent: 100 });
    speak(Infinity);
    await finish(audio ? [video, audio] : [video], made);
    guard();
    muxer.finalize();
    return new Blob([target.buffer], { type: 'video/mp4' });
  } finally {
    if (video.state !== 'closed') video.close();
    if (audio && audio.state !== 'closed') audio.close();
  }
}

// ─────────────────────────── recorded as it plays, where there is no MP4 encoder ───────────────────────────

/** MP4 first: an iPhone does not play WebM. */
const RECORDINGS = ['video/mp4;codecs=avc1.42e028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

/** Sound that is allowed to play. A phone may want a tap for it first. */
async function running(audio: AudioContext, signal: AbortSignal | undefined, report: Report): Promise<void> {
  const is = () => audio.state === 'running';
  const start = () => { void audio.resume().catch(() => undefined); };
  start();
  for (let waited = 0; !is() && waited < 8; waited += 1) await new Promise((resolve) => window.setTimeout(resolve, WAIT_MS));
  if (is()) return;
  report?.({ phase: 'tap', percent: 0 });
  window.addEventListener('click', start, true);
  try {
    while (!is()) {
      check(signal);
      await new Promise((resolve) => window.setTimeout(resolve, WAIT_MS));
    }
  } finally {
    window.removeEventListener('click', start, true);
  }
}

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
    await running(audio, signal, report);
    recorder.start(500);
    const begin = audio.currentTime;
    source.start(begin);
    let [heard, since] = [-1, performance.now()];
    await new Promise<void>((resolve, reject) => {
      const loop = () => {
        if (signal?.aborted) { reject(aborted()); return; }
        const seconds = audio.currentTime - begin;
        if (seconds !== heard) [heard, since] = [seconds, performance.now()];
        // The phone has taken the sound away, and the clock with it.
        else if (performance.now() - since > 8000) { reject(failure()); return; }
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

const heard = ({ voiced, parts, decoded }: Reel, by: string) => ({ voiced, parts, way: `${decoded}-${by}` });

export async function exportWhiteboardVideo(opts: {
  film: Film;
  format: VideoFormat;
  meta: BoardMeta | null;
  theme: BoardTheme;
  voice: BoardVoice;
  signal?: AbortSignal;
  onProgress?: (progress: VideoExportProgress) => void;
}): Promise<ExportedVideo> {
  const { theme, signal, onProgress } = opts;
  const reelFormat = opts.format === 'reel';
  const shape = reelFormat ? TALL : WIDE;
  const film = opts.film.shape === shape ? opts.film : buildFilm(opts.film.steps.map(({ step }) => step), opts.film.dir, shape);
  if (!film.steps.length) throw failure();
  const name = (ext: string) => fileName(opts.meta?.title, reelFormat ? `reel.${ext}` : ext);
  // Phones start sound only right after a tap, so this one is started now, before anything is waited for.
  const speaker = typeof VideoEncoder === 'undefined' ? new AudioContext({ sampleRate: SAMPLE_RATE }) : null;
  void speaker?.resume().catch(() => undefined);
  // A phone that goes to sleep stops making the video.
  const awake = await navigator.wakeLock?.request('screen').catch(() => null);
  let audio = speaker;
  try {
    const reel = await buildReel(film, opts.voice, signal, onProgress);
    onProgress?.({ phase: 'render', percent: 0 });
    const configs = await videoConfigs(reelFormat);
    let sound: AacPacket[] | null = null;
    if (configs.length && !(await encodesSound())) {
      try {
        sound = await ownSound(reel, signal, onProgress);
      } catch (cause) {
        if (signal?.aborted) throw aborted();
        console.warn('The sound could not be encoded', cause);
        configs.length = 0;
      }
    }
    const pictures: Report = (progress) => onProgress?.(sound && progress.phase === 'render'
      ? { ...progress, percent: SOUND_PERCENT + Math.round((progress.percent * (100 - SOUND_PERCENT)) / 100) } : progress);
    for (const config of configs) {
      try {
        const blob = await encodeMp4(config, sound, reel, film, theme, signal, pictures);
        return { blob, filename: name('mp4'), sound: heard(reel, sound ? 'page' : 'browser') };
      } catch (cause) {
        if (signal?.aborted) throw aborted();
        console.warn(`MP4 encoding failed at ${config.width}×${config.height}, ${config.framerate} fps`, cause);
      }
    }
    audio ??= new AudioContext({ sampleRate: SAMPLE_RATE });
    const blob = await recordPlaying(audio, reel, film, theme, signal, onProgress);
    return { blob, filename: name(blob.type === 'video/mp4' ? 'mp4' : 'webm'), sound: heard(reel, 'recorded') };
  } finally {
    void audio?.close().catch(() => undefined);
    void awake?.release().catch(() => undefined);
  }
}
