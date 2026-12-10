import type { CSSProperties, ReactNode } from 'react';
import { IconGlobe, IconSlides } from './icons';

type Kind = 'yt' | 'pdf' | 'web' | 'slides';
type Tile = { kind: Kind; left: string; w: number; h: number; r0: number; r1: number; dur: number; delay: number; far?: boolean; rest: number };

// Fixed positions, so the sky looks the same on every visit and never covers the middle.
const TILES: Tile[] = [
  { kind: 'yt', left: '6%', w: 78, h: 54, r0: -10, r1: 8, dur: 19, delay: -3, rest: 120 },
  { kind: 'pdf', left: '17%', w: 56, h: 72, r0: 6, r1: -12, dur: 23, delay: -14, rest: 520 },
  { kind: 'web', left: '27%', w: 44, h: 44, r0: 0, r1: 20, dur: 27, delay: -6, far: true, rest: 760 },
  { kind: 'yt', left: '40%', w: 60, h: 42, r0: 12, r1: -6, dur: 31, delay: -20, far: true, rest: 80 },
  { kind: 'pdf', left: '58%', w: 48, h: 62, r0: -8, r1: 10, dur: 29, delay: -9, far: true, rest: 820 },
  { kind: 'yt', left: '71%', w: 84, h: 58, r0: 8, r1: -10, dur: 21, delay: -11, rest: 640 },
  { kind: 'pdf', left: '82%', w: 62, h: 80, r0: -6, r1: 14, dur: 25, delay: -1, rest: 260 },
  { kind: 'slides', left: '91%', w: 64, h: 44, r0: 4, r1: -16, dur: 33, delay: -17, rest: 700 },
  { kind: 'web', left: '2%', w: 50, h: 50, r0: -14, r1: 6, dur: 26, delay: -19, rest: 840 },
];

function face(kind: Kind, w: number): ReactNode {
  if (kind === 'yt') return <svg width={w * 0.44} height={w * 0.31} viewBox="0 0 34 24"><rect width="34" height="24" rx="7" fill="#E5352B" /><path d="M14 7l8 5-8 5z" fill="#fff" /></svg>;
  if (kind === 'pdf') return <span style={{ alignSelf: 'end', justifySelf: 'start', margin: 8 }} className="pdf-tag">PDF</span>;
  if (kind === 'web') return <IconGlobe size={w * 0.48} style={{ color: 'var(--web)' }} />;
  return <IconSlides size={w * 0.46} style={{ color: 'var(--blue)' }} />;
}

/** YouTube, PDF and web cards drifting down behind the home page. Still for reduced motion. */
export function FallingSources() {
  return (
    <div className="falling" aria-hidden="true">
      {TILES.map((t, i) => (
        <div
          key={i}
          className={`tile${t.far ? ' far' : ''}`}
          style={{
            left: t.left, width: t.w, height: t.h, borderRadius: t.kind === 'pdf' ? 8 : 14,
            animationDuration: `${t.dur}s`, animationDelay: `${t.delay}s`,
            '--r0': `${t.r0}deg`, '--r1': `${t.r1}deg`, '--rest': `${t.rest}px`,
          } as CSSProperties}
        >
          {face(t.kind, t.w)}
        </div>
      ))}
    </div>
  );
}
