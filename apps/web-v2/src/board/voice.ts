/** The tutor's voice: one recording per text, loaded ahead of time, that can really be paused and
 * go on from the same word. Falls back to the browser's own voice, then to silence. */
import { ApiError, fetchWhiteboardAudio } from '../lib/api';
import { guessSpeech, reactionTo } from './film';
import type { BoardStep, BoardStyle } from './types';

export interface Clip {
  /** Seconds at normal speed; only a guess for the browser's voice. */
  duration: number;
  exact: boolean;
  /** Seconds spoken so far, or null when this voice cannot tell. */
  time: () => number | null;
  ended: () => boolean;
  play: () => Promise<void>;
  pause: () => void;
  stop: () => void;
  setRate: (rate: number) => void;
  setMuted: (muted: boolean) => void;
}

/** A pause in place of a voice, when it is off or there is none. */
export const silentClip = (text: string): Clip => ({
  duration: guessSpeech(text), exact: true, time: () => null, ended: () => false,
  play: () => Promise.resolve(), pause: () => undefined, stop: () => undefined, setRate: () => undefined, setMuted: () => undefined,
});

async function audioClip(url: string, blob: Blob): Promise<Clip> {
  const audio = new Audio();
  audio.preload = 'auto';
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(resolve, 4000);
    audio.onloadedmetadata = () => { window.clearTimeout(timer); resolve(); };
    audio.onerror = () => { window.clearTimeout(timer); reject(new Error('audio')); };
    audio.src = url;
  });
  let duration = audio.duration;
  if (!Number.isFinite(duration) || duration <= 0) {
    // A file without a length in its header: count it.
    duration = (await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await blob.arrayBuffer())).duration;
  }
  let failed = false;
  audio.onerror = () => { failed = true; };
  return {
    duration, exact: true,
    time: () => audio.currentTime,
    ended: () => audio.ended || failed,
    play: () => audio.play(),
    pause: () => audio.pause(),
    stop: () => { audio.pause(); audio.onerror = null; audio.removeAttribute('src'); audio.load(); },
    setRate: (rate) => { audio.defaultPlaybackRate = rate; audio.playbackRate = rate; },
    setMuted: (muted) => { audio.muted = muted; },
  };
}

function browserVoice(lang: string): SpeechSynthesisVoice | null {
  if (!('speechSynthesis' in window)) return null;
  const wanted = lang.toLowerCase();
  const base = wanted.split('-')[0]!;
  const voices = window.speechSynthesis.getVoices();
  return voices.find((v) => v.lang.toLowerCase().replace('_', '-') === wanted) ?? voices.find((v) => v.lang.toLowerCase().startsWith(base)) ?? null;
}

function browserClip(text: string, voice: SpeechSynthesisVoice): Clip {
  const synth = window.speechSynthesis;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  let state: 'new' | 'started' | 'ended' = 'new';
  utterance.onend = utterance.onerror = () => { state = 'ended'; };
  return {
    duration: guessSpeech(text), exact: false, time: () => null, ended: () => state === 'ended',
    play: () => {
      if (state === 'new') { synth.cancel(); state = 'started'; synth.speak(utterance); }
      synth.resume();
      return Promise.resolve();
    },
    pause: () => synth.pause(),
    stop: () => { utterance.onend = utterance.onerror = null; state = 'ended'; synth.cancel(); },
    setRate: (rate) => { if (state === 'new') utterance.rate = rate; },
    setMuted: (muted) => { if (state === 'new') utterance.volume = muted ? 0 : 1; },
  };
}

export class BoardVoice {
  private blobs = new Map<string, Blob>();
  private urls = new Map<string, string>();
  private loading = new Map<string, Promise<Blob | null>>();
  private keys = new Map<string, string>();
  private files = new Map<string, string>();
  private serverOff = false;
  private abort = new AbortController();

  constructor(
    private language: () => string,
    private style: () => BoardStyle | undefined,
    private boardId: () => string | null,
    private tutor: () => string | null,
  ) {}

  /** Learns the server's keys for what these steps say. */
  allow(steps: BoardStep[]): void {
    for (const step of steps) {
      const { voice } = step;
      if (!voice) continue;
      if (voice.say) this.keys.set(step.say, voice.say);
      if (step.kind !== 'ask') continue;
      if (voice.right) this.keys.set(reactionTo(step, step.answer), voice.right);
      if (voice.wrong) this.keys.set(reactionTo(step, step.answer === 0 ? 1 : 0), voice.wrong);
      if (voice.why) this.keys.set(reactionTo(step, null), voice.why);
    }
  }

  /** Recordings that come with the page (the example lesson), by what is said in them. */
  useFiles(files: Map<string, string>): void { this.files = files; }

  private async fetch(text: string): Promise<Blob | null> {
    const file = this.files.get(text);
    if (file) {
      const response = await window.fetch(file, { signal: this.abort.signal }).catch(() => null);
      // A file that is not there comes back as the app's own page.
      return response?.ok && response.headers.get('content-type')?.startsWith('audio/') ? response.blob() : null;
    }
    const key = this.keys.get(text);
    if (!key) return null;
    for (let attempt = 0; attempt < 2 && !this.serverOff && !this.abort.signal.aborted; attempt += 1) {
      try {
        const blob = await fetchWhiteboardAudio({ text, key, language: this.language(), style: this.style(), boardId: this.boardId(), voice: this.tutor() }, this.abort.signal);
        if (blob.size) return blob;
      } catch (cause) {
        // 503: this server has no voice at all, so it is not asked again.
        if (cause instanceof ApiError && cause.status === 503) this.serverOff = true;
        // Refused, or played too often: asking again changes nothing.
        if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500) return null;
      }
    }
    return null;
  }

  /** The recording of a text, from the server once. */
  recording(text: string): Promise<Blob | null> {
    const key = `${this.language()}|${text}`;
    const known = this.blobs.get(key);
    if (known) return Promise.resolve(known);
    let job = this.loading.get(key);
    if (!job) {
      job = this.fetch(text)
        .then((blob) => { if (blob) this.blobs.set(key, blob); return blob; })
        .finally(() => this.loading.delete(key));
      this.loading.set(key, job);
    }
    return job;
  }

  async clip(text: string): Promise<Clip> {
    const blob = await this.recording(text);
    if (blob) {
      const key = `${this.language()}|${text}`;
      let url = this.urls.get(key);
      if (!url) { url = URL.createObjectURL(blob); this.urls.set(key, url); }
      try { return await audioClip(url, blob); } catch { /* not playable here */ }
    }
    const voice = browserVoice(this.language());
    return voice ? browserClip(text, voice) : silentClip(text);
  }

  dispose(): void {
    this.abort.abort();
    this.abort = new AbortController();
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
    this.blobs.clear();
  }
}
