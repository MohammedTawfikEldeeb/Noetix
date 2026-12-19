import type { BoardColor } from './types';

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const f = (n: number) => n.toFixed(1);

/** Generates 2 overlapping hand-drawn rounded-rectangle SVG paths. */
export function sketchRectPaths(w: number, h: number, r: number, seedStr: string): string[] {
  const rand = mulberry32(hashSeed(seedStr));
  const j = (amp: number) => (rand() - 0.5) * amp;
  const radius = Math.min(r, w / 4, h / 4);
  const paths: string[] = [];
  for (let pass = 0; pass < 2; pass++) {
    const pad = 2.5 + pass * 0.7;
    const x0 = pad + j(2.0);
    const y0 = pad + j(2.0);
    const x1 = w - pad + j(2.0);
    const y1 = h - pad + j(2.0);
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    const d = [
      `M ${f(x0 + radius)} ${f(y0 + j(1.5))}`,
      `Q ${f(mx)} ${f(y0 + j(2.8))} ${f(x1 - radius)} ${f(y0 + j(1.6))}`,
      `Q ${f(x1 + j(1.5))} ${f(y0 + j(1.5))} ${f(x1 + j(1.5))} ${f(y0 + radius)}`,
      `Q ${f(x1 + j(2.4))} ${f(my)} ${f(x1 + j(1.6))} ${f(y1 - radius)}`,
      `Q ${f(x1 + j(1.5))} ${f(y1 + j(1.5))} ${f(x1 - radius)} ${f(y1 + j(1.5))}`,
      `Q ${f(mx)} ${f(y1 + j(2.8))} ${f(x0 + radius)} ${f(y1 + j(1.6))}`,
      `Q ${f(x0 + j(1.5))} ${f(y1 + j(1.5))} ${f(x0 + j(1.5))} ${f(y1 - radius)}`,
      `Q ${f(x0 + j(2.4))} ${f(my)} ${f(x0 + j(1.6))} ${f(y0 + radius)}`,
      `Q ${f(x0 + j(1.5))} ${f(y0 + j(1.5))} ${f(x0 + radius)} ${f(y0 + j(1.5))}`,
    ].join(' ');
    paths.push(d);
  }
  return paths;
}

export function sketchUnderlinePath(w: number, seedStr: string): string {
  const rand = mulberry32(hashSeed(seedStr));
  const j = (amp: number) => (rand() - 0.5) * amp;
  const y = 7;
  return `M ${f(2)} ${f(y + j(2.5))} Q ${f(w * 0.35)} ${f(y - 3 + j(2))} ${f(w * 0.65)} ${f(y + 1.5 + j(2))} T ${f(w - 2)} ${f(y + j(2.5))}`;
}

export function sketchArrowPaths(x1: number, y1: number, x2: number, y2: number, seedStr: string): [string, string] {
  const rand = mulberry32(hashSeed(seedStr));
  const j = (amp: number) => (rand() - 0.5) * amp;
  const mx = (x1 + x2) / 2 + j(4);
  const my = (y1 + y2) / 2 + j(4);
  const shaft = `M ${f(x1)} ${f(y1)} Q ${f(mx)} ${f(my)} ${f(x2)} ${f(y2)}`;
  const angle = Math.atan2(y2 - my, x2 - mx);
  const headLen = 9;
  const a1 = angle - Math.PI * 0.8;
  const a2 = angle + Math.PI * 0.8;
  const head = `M ${f(x2 + Math.cos(a1) * headLen)} ${f(y2 + Math.sin(a1) * headLen)} L ${f(x2)} ${f(y2)} L ${f(x2 + Math.cos(a2) * headLen)} ${f(y2 + Math.sin(a2) * headLen)}`;
  return [shaft, head];
}

export function sketchCurveArrowPaths(
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  x2: number,
  y2: number,
  seedStr: string,
): [string, string] {
  const rand = mulberry32(hashSeed(seedStr));
  const j = (amp: number) => (rand() - 0.5) * amp;
  const cpx = cx + j(5);
  const cpy = cy + j(5);
  const shaft = `M ${f(x1)} ${f(y1)} Q ${f(cpx)} ${f(cpy)} ${f(x2)} ${f(y2)}`;
  const angle = Math.atan2(y2 - cpy, x2 - cpx);
  const headLen = 8.5;
  const a1 = angle - Math.PI * 0.82;
  const a2 = angle + Math.PI * 0.82;
  const head = `M ${f(x2 + Math.cos(a1) * headLen)} ${f(y2 + Math.sin(a1) * headLen)} L ${f(x2)} ${f(y2)} L ${f(x2 + Math.cos(a2) * headLen)} ${f(y2 + Math.sin(a2) * headLen)}`;
  return [shaft, head];
}

export function sketchCirclePath(w: number, h: number, seedStr: string): string {
  const rand = mulberry32(hashSeed(seedStr));
  const j = (amp: number) => (rand() - 0.5) * amp;
  const rx = w / 2 - 4;
  const ry = h / 2 - 4;
  const cx = w / 2;
  const cy = h / 2;
  return [
    `M ${f(cx)} ${f(cy - ry + j(2))}`,
    `C ${f(cx + rx * 0.72)} ${f(cy - ry + j(2.5))}, ${f(cx + rx + j(2))} ${f(cy - ry * 0.45)}, ${f(cx + rx + j(1.8))} ${f(cy)}`,
    `C ${f(cx + rx + j(2))} ${f(cy + ry * 0.52)}, ${f(cx + rx * 0.68)} ${f(cy + ry + j(2.5))}, ${f(cx + j(2))} ${f(cy + ry + j(1.8))}`,
    `C ${f(cx - rx * 0.7)} ${f(cy + ry + j(2.5))}, ${f(cx - rx + j(2))} ${f(cy + ry * 0.48)}, ${f(cx - rx + j(1.8))} ${f(cy)}`,
    `C ${f(cx - rx + j(2))} ${f(cy - ry * 0.52)}, ${f(cx - rx * 0.62)} ${f(cy - ry + j(2.5))}, ${f(cx + 3)} ${f(cy - ry + j(2))}`,
  ].join(' ');
}

/** Wide organic translucent highlighter marker sweep behind key titles/callouts. */
export function sketchHighlightPath(w: number, h: number, seedStr: string): string {
  const rand = mulberry32(hashSeed(seedStr));
  const j = (amp: number) => (rand() - 0.5) * amp;
  const y = h * 0.56;
  return `M ${f(4)} ${f(y + j(3))} Q ${f(w * 0.35)} ${f(y - 3 + j(3))} ${f(w * 0.7)} ${f(y + 2 + j(3))} T ${f(w - 4)} ${f(y + j(3))}`;
}

/** Hand-drawn marker checkmark (24x24 viewBox). */
export function sketchCheckPath(seedStr: string): string {
  const rand = mulberry32(hashSeed(seedStr));
  const j = (amp: number) => (rand() - 0.5) * amp;
  return `M ${f(4.5 + j(1))} ${f(12.5 + j(1))} L ${f(9.8 + j(1))} ${f(17.5 + j(1))} L ${f(19.5 + j(1))} ${f(6.5 + j(1))}`;
}

interface ColorTokens {
  stroke: string;
  soft: string;
  ink: string;
}

export const BOARD_PALETTE: Record<'white' | 'chalk', Record<BoardColor, ColorTokens>> = {
  white: {
    ink: { stroke: '#222326', soft: 'rgba(34, 35, 38, 0.06)', ink: '#1a1b1e' },
    blue: { stroke: '#1f5ff3', soft: 'rgba(31, 95, 243, 0.10)', ink: '#1849bf' },
    violet: { stroke: '#7c3aed', soft: 'rgba(124, 58, 237, 0.10)', ink: '#5b21b6' },
    teal: { stroke: '#0d9488', soft: 'rgba(13, 148, 136, 0.11)', ink: '#0f766e' },
    amber: { stroke: '#d97706', soft: 'rgba(245, 158, 11, 0.16)', ink: '#92400e' },
    rose: { stroke: '#e11d48', soft: 'rgba(225, 29, 72, 0.10)', ink: '#be123c' },
    green: { stroke: '#16a34a', soft: 'rgba(22, 163, 74, 0.11)', ink: '#15803d' },
  },
  chalk: {
    ink: { stroke: '#eceff4', soft: 'rgba(255, 255, 255, 0.07)', ink: '#f8fafc' },
    blue: { stroke: '#7db1ff', soft: 'rgba(125, 177, 255, 0.13)', ink: '#b3d1ff' },
    violet: { stroke: '#c4a6ff', soft: 'rgba(196, 166, 255, 0.13)', ink: '#dfd0ff' },
    teal: { stroke: '#6ee7d8', soft: 'rgba(110, 231, 216, 0.13)', ink: '#a7f3eb' },
    amber: { stroke: '#ffd166', soft: 'rgba(255, 209, 102, 0.16)', ink: '#ffe599' },
    rose: { stroke: '#ff8fa3', soft: 'rgba(255, 143, 163, 0.13)', ink: '#ffb8c6' },
    green: { stroke: '#86efac', soft: 'rgba(134, 239, 172, 0.13)', ink: '#bbf7d0' },
  },
};
