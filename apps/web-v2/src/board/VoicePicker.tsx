import { useEffect, useRef, useState } from 'react';
import { IconPause, IconPlay } from '../components/icons';
import { t } from '../i18n';
import type { TutorVoice } from '../lib/api';

const GENDER = { woman: t('Woman'), man: t('Man') };
const TONE: Record<string, string> = {
  warm: t('Warm'), calm: t('Calm'), lively: t('Lively'), clear: t('Clear'), british: t('British'),
};

/** Who teaches: the voices of one language, each with a sample to hear first. */
export function VoicePicker({ voices, value, onChange }: { voices: TutorVoice[]; value: string; onChange: (id: string) => void }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);

  useEffect(() => () => audio.current?.pause(), []);

  const hear = (id: string) => {
    audio.current?.pause();
    if (playing === id) { setPlaying(null); return; }
    const sample = new Audio(`/voices/${id}.mp3`);
    const over = () => { if (audio.current === sample) setPlaying(null); };
    audio.current = sample;
    sample.onended = sample.onerror = over;
    setPlaying(id);
    sample.play().catch(over);
  };

  return (
    <div className="voice-grid" role="radiogroup" aria-label={t('Tutor’s voice')}>
      {voices.map((voice) => (
        <div key={voice.id} className={`voice-card${voice.id === value ? ' on' : ''}`}>
          <button
            type="button"
            className="voice-hear"
            aria-label={playing === voice.id ? t('Stop') : t('Hear {name}', { name: voice.name })}
            onClick={() => hear(voice.id)}
          >
            {playing === voice.id ? <IconPause size={14} /> : <IconPlay size={14} />}
          </button>
          <button type="button" role="radio" aria-checked={voice.id === value} className="voice-pick" onClick={() => onChange(voice.id)}>
            <b><bdi>{voice.name}</bdi></b>
            <small>{GENDER[voice.gender]} · {TONE[voice.tone] ?? voice.tone}</small>
          </button>
        </div>
      ))}
    </div>
  );
}
