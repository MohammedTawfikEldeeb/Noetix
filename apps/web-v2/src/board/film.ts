/** Turns the lesson's steps into a film: where every thing sits on the board, and when each move
 * of the hand happens while the voice speaks. The player and the video export both show this
 * film through paint.ts, so a downloaded video is the lesson as it looked on screen. */
import '@fontsource-variable/caveat';
import '@fontsource/aref-ruqaa/700.css';
import '@fontsource-variable/cairo';
import { BOARD_ICONS } from './icons';
import { mathImage, plainFormula, prepareMath } from './math';
import {
  sketchArrowPaths, sketchCheckPath, sketchCirclePath, sketchCurveArrowPaths, sketchHighlightPath, sketchRectPaths, sketchUnderlinePath,
} from './sketch';
import type { AskStep, BoardColor, BoardPoint, BoardStep, DrawMove } from './types';

/** The board itself. What the tutor draws is laid out for its form, not cropped or squeezed into it. */
export interface BoardShape {
  w: number;
  h: number;
  /** Where things are drawn; the rest is the title and, on a reel, what the app puts over the video. */
  area: { left: number; right: number; top: number; bottom: number };
  title: { y: number; size: number; small: number; lines: number; margin: number };
  sign: { x: number; y: number; size: number; align: 'right' | 'center' };
}
/** The screen, and the usual video (16:9). */
export const WIDE: BoardShape = {
  w: 1280, h: 720, area: { left: 44, right: 1236, top: 112, bottom: 690 },
  title: { y: 60, size: 41, small: 30, lines: 1, margin: 100 }, sign: { x: 1262, y: 710, size: 24, align: 'right' },
};
/** A video for Reels, Shorts and TikTok (9:16). They cover the top and the bottom with their own buttons. */
export const TALL: BoardShape = {
  w: 720, h: 1280, area: { left: 28, right: 692, top: 262, bottom: 1010 },
  title: { y: 192, size: 46, small: 36, lines: 2, margin: 40 }, sign: { x: 360, y: 1056, size: 32, align: 'center' },
};
/** A phone held upright: as wide as a reel and as high as the room there is, with nothing over it but the subtitles. */
export function phoneShape(width: number, height: number): BoardShape {
  const h = Math.round(clamp((TALL.w * height) / Math.max(1, width), 940, 1560));
  return {
    w: TALL.w, h, area: { left: 28, right: 692, top: 150, bottom: h - 165 },
    title: { ...TALL.title, y: 82 }, sign: { x: 360, y: h - 20, size: 26, align: 'center' },
  };
}
/** A tall side panel beside a video or PDF: upright like a reel, with subtitles below the board. */
export function panelShape(width: number, height: number): BoardShape {
  const raw = clamp((TALL.w * height) / Math.max(1, width), 880, 1440);
  const h = Math.round(raw / 80) * 80;
  return {
    w: TALL.w, h, area: { left: 28, right: 692, top: 145, bottom: h - 56 },
    title: { ...TALL.title, y: 78 }, sign: { x: 360, y: h - 18, size: 24, align: 'center' },
  };
}
const GAP = 26;

const HAND = '"Caveat Variable", "Aref Ruqaa", "Cairo Variable", "Noto Sans Devanagari", "Yu Gothic", "Malgun Gothic", "Microsoft YaHei", cursive';
export const PLAIN_MATH_FONT = '500 38px "JetBrains Mono Variable", monospace';
export const handFont = (size: number, weight = 700) => `${weight} ${size}px ${HAND}`;

export interface Rect { x: number; y: number; w: number; h: number }
export interface Stroke { path: Path2D; length: number; pointAt: (distance: number) => { x: number; y: number } }
export interface TextBlock { lines: { text: string; width: number }[]; font: string; lineHeight: number; rtl: boolean; w: number; h: number; chars: number }

/** Something drawn on the board. */
export interface Item {
  type: 'item';
  key: string;
  move: DrawMove;
  color: BoardColor;
  rect: Rect;
  scale: number;
  strokes: Stroke[];
  text?: TextBlock;
  note?: TextBlock;
  sketch?: { bounds: Rect; fit: number; w: number };
  plot?: { curve: Stroke; axes: Stroke[]; x?: TextBlock; y?: TextBlock };
}
export interface Connector { type: 'arrow'; key: string; color: BoardColor; shaft: Stroke; head: Stroke; text?: TextBlock; at: { x: number; y: number }; ends: Item[] }
export interface Mark { type: 'mark'; key: string; color: BoardColor; how: 'circle' | 'underline' | 'highlight' | 'cross' | 'check'; strokes: Stroke[]; origin: { x: number; y: number }; on: Item }
export interface Erase { type: 'erase'; key: string; on: Item }
export type Action = (Item | Connector | Mark | Erase) & { seconds: number; cue: number | null };

export interface AskCard { rect: Rect; question: TextBlock; options: { rect: Rect; text: TextBlock }[]; strokes: Stroke[] }
export type PageTitle = TextBlock & { underline: Stroke };

export interface FilmStep {
  step: BoardStep;
  index: number;
  page: string;
  title?: PageTitle;
  /** This step is the first of its page. */
  opensPage: boolean;
  actions: Action[];
  card?: AskCard;
}
export interface Film { steps: FilmStep[]; dir: 'ltr' | 'rtl'; shape: BoardShape }

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

// ─────────────────────────── strokes and text ───────────────────────────

function pathNode(d: string): SVGPathElement {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  node.setAttribute('d', d);
  return node;
}

function stroke(d: string): Stroke {
  const node = pathNode(d);
  let length = 0;
  try { length = node.getTotalLength(); } catch { /* an odd path still draws */ }
  return { path: new Path2D(d), length: Math.max(1, length), pointAt: (distance) => node.getPointAtLength(distance) };
}

/** One stroke per pen-down, so a drawing appears line after line. */
const strokesOf = (d: string): Stroke[] => d.split(/(?=M)/).map((part) => part.trim()).filter((part) => /\d/.test(part)).map(stroke);

function boundsOf(d: string): Rect | null {
  try {
    const node = pathNode(d);
    const total = node.getTotalLength();
    if (!(total > 0)) return null;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i <= 160; i += 1) {
      const p = node.getPointAtLength((total * i) / 160);
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  } catch {
    return null;
  }
}

let measurer: CanvasRenderingContext2D | null = null;
function widthOf(text: string, font: string): number {
  measurer ??= document.createElement('canvas').getContext('2d')!;
  measurer.font = font;
  return measurer.measureText(text).width;
}

const ARABIC = /[֐-ࣿ]/;
/** The direction of a text is that of the first letter that has one. */
const isRtl = (text: string): boolean => /^[^A-Za-zÀ-ɏͰ-ӿ]*[֐-ࣿיִ-ﻼ]/.test(text);

/** A word wider than the line (or a language without spaces) is broken between letters. */
function breakWord(word: string, font: string, maxWidth: number): string[] {
  if (widthOf(word, font) <= maxWidth) return [word];
  const parts: string[] = [];
  for (const char of word) {
    const last = parts[parts.length - 1];
    if (last !== undefined && widthOf(last + char, font) <= maxWidth) parts[parts.length - 1] = last + char;
    else parts.push(char);
  }
  return parts;
}

function layoutText(text: string, latinSize: number, maxWidth: number, weight = 700): TextBlock {
  // The Arabic hand is drawn smaller than the Latin one at the same size.
  const arabic = ARABIC.test(text);
  const size = arabic ? latinSize * 1.2 : latinSize;
  const font = handFont(size, weight);
  const lines: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean).flatMap((w) => breakWord(w, font, maxWidth))) {
    const last = lines[lines.length - 1];
    if (last !== undefined && widthOf(`${last} ${word}`, font) <= maxWidth) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  const measured = lines.map((line) => ({ text: line, width: widthOf(line, font) }));
  const lineHeight = size * (arabic ? 1.3 : 1.14);
  return { lines: measured, font, lineHeight, rtl: isRtl(text), w: Math.max(0, ...measured.map((l) => l.width)), h: lineHeight * measured.length, chars: text.length };
}

// ─────────────────────────── things ───────────────────────────

const WRITE = { l: { size: 56, max: 640 }, m: { size: 38, max: 440 }, s: { size: 29, max: 340 } } as const;
export const ICON_SIZE = 92;
const SKETCH_SIZE = 190;
export const PLOT = { w: 330, h: 200 };

/** A curve through the points that never overshoots them (a step stays a step). */
function curvePath(p: [number, number][]): string {
  const n = (value: number) => value.toFixed(1);
  const start = `M ${n(p[0]![0])} ${n(p[0]![1])}`;
  const rising = p.every((point, i) => i === 0 || point[0] > p[i - 1]![0]);
  if (!rising || p.length < 3) return start + p.slice(1).map(([x, y]) => ` L ${n(x)} ${n(y)}`).join('');
  const slopes = p.slice(1).map((point, i) => (point[1] - p[i]![1]) / (point[0] - p[i]![0]));
  const tangents = p.map((_, i) => {
    if (i === 0) return slopes[0]!;
    if (i === p.length - 1) return slopes[i - 1]!;
    const [a, b] = [slopes[i - 1]!, slopes[i]!];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return start + p.slice(1).map((point, i) => {
    const from = p[i]!;
    const third = (point[0] - from[0]) / 3;
    return ` C ${n(from[0] + third)} ${n(from[1] + tangents[i]! * third)} ${n(point[0] - third)} ${n(point[1] - tangents[i + 1]! * third)} ${n(point[0])} ${n(point[1])}`;
  }).join('');
}

function plotOf(move: Extract<DrawMove, { do: 'plot' }>, key: string, scale: number): NonNullable<Item['plot']> {
  const w = PLOT.w * scale;
  const h = PLOT.h * scale;
  const xs = move.points.map((p) => p[0]);
  const ys = move.points.map((p) => p[1]);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [low, y1] = [Math.min(...ys), Math.max(...ys)];
  // Zero belongs on the picture unless the values are nowhere near it.
  const y0 = low > 0 && low < y1 * 0.6 ? 0 : low;
  const px = (x: number) => ((x - x0) / (x1 - x0 || 1)) * (w - 16) + 8;
  const py = (y: number) => h - 10 - ((y - y0) / (y1 - y0 || 1)) * (h - 30);
  const axisX = x0 < 0 && x1 > 0 ? px(0) : 8;
  const axisY = y0 < 0 && y1 > 0 ? py(0) : h - 10;
  const axes = [...sketchArrowPaths(0, axisY, w + 8, axisY, `${key}-x`), ...sketchArrowPaths(axisX, h, axisX, 0, `${key}-y`)];
  return {
    curve: stroke(curvePath(move.points.map(([x, y]) => [px(x), py(y)]))),
    axes: axes.map(stroke),
    ...(move.x ? { x: layoutText(move.x, 24 * scale, w) } : {}),
    ...(move.y ? { y: layoutText(move.y, 24 * scale, w) } : {}),
  };
}

function build(move: DrawMove, key: string, scale: number): Item | null {
  const item: Item = { type: 'item', key, move, color: move.color ?? 'ink', rect: { x: 0, y: 0, w: 0, h: 0 }, scale, strokes: [] };
  const sized = (w: number, h: number): Item => { item.rect.w = w; item.rect.h = h; return item; };
  const caption = (text: string | undefined, width: number) => { if (text) item.text = layoutText(text, 28 * scale, width * scale); };
  const below = () => (item.text ? item.text.h + 6 : 0);

  switch (move.do) {
    case 'write': {
      const { size, max } = WRITE[move.size] ?? WRITE.m;
      item.text = layoutText(move.text, size * scale, max * scale);
      return sized(item.text.w + 8, item.text.h);
    }
    case 'box': {
      item.text = layoutText(move.text, 34 * scale, 250 * scale);
      if (move.note) item.note = layoutText(move.note, 25 * scale, 250 * scale, 500);
      const w = Math.max(item.text.w, item.note?.w ?? 0);
      const h = item.text.h + (item.note ? item.note.h + 4 : 0);
      const round = move.shape === 'circle';
      sized((round ? w * 1.3 : w) + 48 * scale, round ? h * 1.4 + 40 * scale : h + 30 * scale);
      item.strokes = (round ? [sketchCirclePath(item.rect.w, item.rect.h, key)] : sketchRectPaths(item.rect.w, item.rect.h, 16, key)).map(stroke);
      return item;
    }
    case 'icon': {
      const d = BOARD_ICONS[move.name];
      if (!d) return move.text ? build({ ...move, do: 'write', text: move.text, size: 'm' }, key, scale) : null;
      item.strokes = strokesOf(d);
      caption(move.text, 230);
      return sized(Math.max(ICON_SIZE * scale, item.text?.w ?? 0), ICON_SIZE * scale + below());
    }
    case 'sketch': {
      const bounds = boundsOf(move.path);
      if (!bounds) return null;
      const fit = (SKETCH_SIZE * scale) / Math.max(bounds.w, bounds.h, 1);
      const w = bounds.w * fit + 10;
      item.strokes = strokesOf(move.path);
      if (!item.strokes.length) item.strokes = [stroke(move.path)];
      item.sketch = { bounds, fit, w };
      caption(move.text, 260);
      return sized(Math.max(w, item.text?.w ?? 0), bounds.h * fit + 10 + below());
    }
    case 'plot':
      item.plot = plotOf(move, key, scale);
      caption(move.text, PLOT.w);
      return sized(PLOT.w * scale + 14, PLOT.h * scale + 8 + (item.plot.x?.h ?? 0) + (item.plot.y?.h ?? 0) + below());
    case 'formula': {
      const image = mathImage(move.latex);
      const natural = image?.ink ? image : { w: widthOf(plainFormula(move.latex), PLAIN_MATH_FONT) + 12, h: 52 };
      const fit = Math.min(1.08, 600 / natural.w) * scale;
      return sized(natural.w * fit, natural.h * fit);
    }
    default:
      return null;
  }
}

// ─────────────────────────── placing ───────────────────────────

const overlap = (a: Rect, b: Rect, gap = GAP): number => {
  const w = Math.min(a.x + a.w, b.x + b.w) + gap - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) + gap - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
};

const within = (cx: number, cy: number, w: number, h: number, area: BoardShape['area']): Rect => ({
  x: clamp(cx - w / 2, area.left, Math.max(area.left, area.right - w)),
  y: clamp(cy - h / 2, area.top, Math.max(area.top, area.bottom - h)),
  w, h,
});

/** Where a thing of this size goes: where the tutor wants it, or as near as there is room. */
function place(w: number, h: number, at: BoardPoint | undefined, taken: Rect[], rtl: boolean, shape: BoardShape): { rect: Rect; clash: number } {
  const { area } = shape;
  let best = { rect: { x: 0, y: 0, w, h }, clash: Infinity };
  const tryAt = (cx: number, cy: number): boolean => {
    const rect = within(cx, cy, w, h, area);
    const clash = taken.reduce((sum, other) => sum + overlap(rect, other), 0);
    if (clash < best.clash) best = { rect, clash };
    return clash === 0;
  };
  if (at) {
    // The tutor thinks of the wide board; the same place in the area of another one.
    const across = ((at[0] / 100) * WIDE.w - WIDE.area.left) / (WIDE.area.right - WIDE.area.left);
    const down = ((at[1] / 100) * WIDE.h - WIDE.area.top) / (WIDE.area.bottom - WIDE.area.top);
    const cx = area.left + across * (area.right - area.left);
    const cy = area.top + down * (area.bottom - area.top);
    // Beside on a wide board, above or below on a tall one.
    const stretch = shape.w > shape.h ? 1.25 : 0.7;
    if (tryAt(cx, cy)) return best;
    for (let radius = 22; radius <= Math.max(760, shape.h * 0.7); radius += 22) {
      const turns = Math.max(8, Math.round(radius / 12));
      for (let i = 0; i < turns; i += 1) {
        const angle = (i / turns) * Math.PI * 2;
        if (tryAt(cx + Math.cos(angle) * radius * stretch, cy + Math.sin(angle) * radius)) return best;
      }
    }
    return best;
  }
  for (let y = area.top + h / 2; y <= area.bottom - h / 2 + 1; y += 36) {
    for (let step = 0; step <= 24; step += 1) {
      const along = (step / 24) * Math.max(0, area.right - area.left - w) + w / 2;
      if (tryAt(rtl ? area.right - along : area.left + along, y)) return best;
    }
  }
  if (best.clash === Infinity) tryAt(shape.w / 2, shape.h / 2);
  return best;
}

interface Spot { base: number; scale: number; cx: number; cy: number; w: number; h: number; born: number; gone: number; at: BoardPoint; settled: boolean }

/** The pages of the wide board on an upright one: everything keeps its place among the others, as large as there is room for.
 * `settled`: what has been seen already, which stays as it is when more of the lesson comes in. */
function upright(wide: Film, shape: BoardShape, settled: ReadonlyMap<string, Item>): Map<string, Spot> {
  const { area } = shape;
  const squeeze = (area.right - area.left) / (WIDE.area.right - WIDE.area.left);
  const stretch = (area.bottom - area.top) / (WIDE.area.bottom - WIDE.area.top);
  const spots = new Map<string, Spot>();
  const pages = new Map<string, Spot[]>();
  const linked = new Map<Spot, Set<Spot>>();
  let now = 0;
  for (const step of wide.steps) {
    for (const action of step.actions) {
      now += 1;
      if (action.type === 'item') {
        const { x, y, w, h } = action.rect;
        const [cx, cy] = [x + w / 2, y + h / 2];
        const seen = settled.get(action.key);
        const spot: Spot = {
          base: action.scale, scale: seen ? seen.scale / action.scale : 1, settled: Boolean(seen),
          cx: seen ? seen.rect.x + seen.rect.w / 2 : area.left + (cx - WIDE.area.left) * squeeze,
          cy: seen ? seen.rect.y + seen.rect.h / 2 : area.top + (cy - WIDE.area.top) * stretch,
          w, h, born: now, gone: Infinity, at: [(cx / WIDE.w) * 100, (cy / WIDE.h) * 100],
        };
        spots.set(action.key, spot);
        pages.set(step.page, [...(pages.get(step.page) ?? []), spot]);
      } else if (action.type === 'erase') {
        const spot = spots.get(action.on.key);
        if (spot) spot.gone = now;
      } else if (action.type === 'arrow') {
        const [a, b] = action.ends.map((end) => spots.get(end.key));
        if (a && b) linked.set(a, (linked.get(a) ?? new Set()).add(b));
      }
    }
  }
  const rectOf = (s: Spot) => within(s.cx, s.cy, s.w * s.scale, s.h * s.scale, area);
  for (const page of pages.values()) {
    const pairs = page.flatMap((a, i) => page.slice(i + 1).filter((b) => a.gone > b.born).map((b) => {
      // An arrow needs some length to be seen.
      const gap = linked.get(a)?.has(b) || linked.get(b)?.has(a) ? 58 : 22;
      return { a, b, gap };
    }));
    const canShrink = (s: Spot) => !s.settled && s.scale > squeeze;
    /** Parts everything that meets: by moving up and down, of which there is plenty of room, and by size. */
    const part = (move: boolean): boolean => {
      for (let round = 0; round < 240; round += 1) {
        let met = false;
        for (const { a, b, gap } of pairs) {
          const [ra, rb] = [rectOf(a), rectOf(b)];
          if (!overlap(ra, rb, gap)) continue;
          const [large, small] = a.scale >= b.scale ? [a, b] : [b, a];
          const [over, under] = a.cy <= b.cy ? [a, b] : [b, a];
          // Side by side stays side by side; what was above the other may go further up.
          const stacked = under.cy - over.cy > 0.3 * ((ra.h + rb.h) / 2);
          if (move && stacked && large.scale <= 0.86) {
            const deep = Math.min(ra.y + ra.h, rb.y + rb.h) + gap - Math.max(ra.y, rb.y);
            const step = Math.min(12, deep / 2 + 1);
            const up = !over.settled && over.cy - step - (over.h * over.scale) / 2 >= area.top;
            const down = !under.settled && under.cy + step + (under.h * under.scale) / 2 <= area.bottom;
            if (up) over.cy -= step;
            if (down) under.cy += step;
            if (up || down) { met = true; continue; }
          }
          const which = canShrink(large) ? large : canShrink(small) ? small : null;
          if (!which) continue;
          which.scale = Math.max(squeeze, which.scale * 0.96);
          met = true;
        }
        if (!met) return !pairs.some(({ a, b }) => overlap(rectOf(a), rectOf(b), 4));
      }
      return false;
    };
    const before = page.map((s) => ({ ...s }));
    if (!part(true)) {
      // Too full for that. Made as small as the board itself was, everything fits just as it did there.
      page.forEach((s, i) => Object.assign(s, before[i]));
      part(false);
    }
    // Things that were alike stay alike.
    const least = Math.min(...page.map((s) => s.scale));
    for (const s of page) if (!s.settled) s.scale = Math.min(s.scale, least * 1.5);
  }
  return spots;
}

function edgePoint(rect: Rect, toX: number, toY: number, gap: number): { x: number; y: number } {
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const dx = toX - cx;
  const dy = toY - cy;
  const k = Math.min((rect.w / 2 + gap) / Math.max(0.001, Math.abs(dx)), (rect.h / 2 + gap) / Math.max(0.001, Math.abs(dy)));
  return { x: cx + dx * k, y: cy + dy * k };
}

function connect(move: Extract<DrawMove, { do: 'arrow' }>, key: string, a: Item, b: Item, taken: Rect[], shape: BoardShape): Connector {
  const { area } = shape;
  const centre = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  const [ca, cb] = [centre(a.rect), centre(b.rect)];
  const from = edgePoint(a.rect, cb.x, cb.y, 8);
  const to = edgePoint(b.rect, ca.x, ca.y, 10);
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const normal = { x: -(to.y - from.y) / length, y: (to.x - from.x) / length };
  const others = taken.filter((r) => r !== a.rect && r !== b.rect);
  const bendAt = (bend: number) => ({ x: (from.x + to.x) / 2 + normal.x * bend, y: (from.y + to.y) / 2 + normal.y * bend });
  // Bend away from whatever stands between the two ends.
  const hits = (bend: number) => {
    const c = bendAt(bend);
    let count = 0;
    for (let i = 1; i < 12; i += 1) {
      const k = i / 12;
      const x = (1 - k) ** 2 * from.x + 2 * (1 - k) * k * c.x + k * k * to.x;
      const y = (1 - k) ** 2 * from.y + 2 * (1 - k) * k * c.y + k * k * to.y;
      if (x < 12 || x > shape.w - 12 || y < area.top - 42 || y > area.bottom + 22) count += 1;
      if (others.some((r) => x > r.x - 4 && x < r.x + r.w + 4 && y > r.y - 4 && y < r.y + r.h + 4)) count += 1;
    }
    return count;
  };
  const small = Math.min(26, length * 0.12);
  const bend = [-small, small, -90, 90, -180, 180, -280, 280].reduce((best, next) => (hits(next) < hits(best) ? next : best));
  const c = bendAt(bend);
  const [shaft, head] = sketchCurveArrowPaths(from.x, from.y, c.x, c.y, to.x, to.y, key);
  const middle = { x: (from.x + 2 * c.x + to.x) / 4, y: (from.y + 2 * c.y + to.y) / 4 };
  const text = move.text ? layoutText(move.text, 25, 200, 600) : undefined;
  let at = middle;
  if (text) {
    // The label goes beside the line, wherever it covers the least.
    const beside = Math.abs(normal.x) * (text.w / 2) + Math.abs(normal.y) * (text.h / 2) + 8;
    const cover = (p: { x: number; y: number }) => {
      const rect = { x: p.x - text.w / 2, y: p.y - text.h / 2, w: text.w, h: text.h };
      const outside = rect.x < 16 || rect.x + rect.w > shape.w - 16 || rect.y < area.top - 28 || rect.y + rect.h > area.bottom + 18;
      return taken.reduce((sum, other) => sum + overlap(rect, other, 4), outside ? 1e6 : 0);
    };
    const spots = [0, -beside, beside, -beside * 1.8, beside * 1.8].map((off) => ({ x: middle.x + normal.x * off, y: middle.y + normal.y * off }));
    if (length < text.w + 70) spots.shift(); // no room on a short line
    at = spots.reduce((best, next) => (cover(next) < cover(best) ? next : best));
    taken.push({ x: at.x - text.w / 2, y: at.y - text.h / 2, w: text.w, h: text.h });
  }
  // What is drawn later keeps off the line too.
  for (let i = 1; i < 8; i += 1) {
    const k = i / 8;
    taken.push({ x: (1 - k) ** 2 * from.x + 2 * (1 - k) * k * c.x + k * k * to.x - 2, y: (1 - k) ** 2 * from.y + 2 * (1 - k) * k * c.y + k * k * to.y - 2, w: 4, h: 4 });
  }
  return {
    type: 'arrow', key, color: move.color ?? b.color, shaft: stroke(shaft), head: stroke(head), ends: [a, b],
    ...(text ? { text } : {}),
    at,
  };
}

function markOn(move: Extract<DrawMove, { do: 'mark' }>, key: string, on: Item): Mark {
  const { x, y, w, h } = on.rect;
  const mark: Mark = { type: 'mark', key, color: move.color ?? 'amber', how: move.how, strokes: [], origin: { x, y }, on };
  switch (move.how) {
    case 'underline':
      mark.origin = { x, y: y + h - 2 };
      mark.strokes = [stroke(sketchUnderlinePath(w, key))];
      break;
    case 'highlight':
      mark.origin = { x: x - 4, y };
      mark.strokes = [stroke(sketchHighlightPath(w + 8, h, key))];
      break;
    case 'cross':
      mark.strokes = [
        stroke(`M ${w * 0.08} ${h * 0.1} Q ${w * 0.45} ${h * 0.55} ${w * 0.92} ${h * 0.9}`),
        stroke(`M ${w * 0.92} ${h * 0.08} Q ${w * 0.5} ${h * 0.5} ${w * 0.08} ${h * 0.92}`),
      ];
      break;
    case 'check':
      mark.origin = { x: x + w - 8, y: y - 26 };
      mark.strokes = [stroke(sketchCheckPath(key))];
      break;
    default:
      mark.origin = { x: x - 18, y: y - 14 };
      mark.strokes = [stroke(sketchCirclePath(w + 36, h + 28, key))];
  }
  return mark;
}

function askCard(step: AskStep, shape: BoardShape): AskCard {
  const w = Math.min(880, shape.w - 60);
  const middle = shape === WIDE ? shape.h / 2 : (shape.area.top + shape.area.bottom) / 2;
  const question = layoutText(step.question, 42, w - 110);
  const options = step.options.map((option) => layoutText(option, 33, w - 190));
  const heights = options.map((option) => Math.max(62, option.h + 22));
  const h = 40 + question.h + 26 + heights.reduce((sum, height) => sum + height + 14, 0) + 24;
  const rect = { x: (shape.w - w) / 2, y: Math.max(24, middle - h / 2), w, h };
  let y = rect.y + 40 + question.h + 26;
  return {
    rect,
    question,
    options: options.map((text, i) => {
      const option = { rect: { x: rect.x + 55, y, w: w - 110, h: heights[i]! }, text };
      y += heights[i]! + 14;
      return option;
    }),
    strokes: sketchRectPaths(w, h, 26, step.id).map(stroke),
  };
}

// ─────────────────────────── building the film ───────────────────────────

const secondsOf = (action: Item | Connector | Mark | Erase): number => {
  if (action.type === 'arrow') return action.text ? 0.8 : 0.55;
  if (action.type === 'mark') return 0.55;
  if (action.type === 'erase') return 0.5;
  const letters = (action.text?.chars ?? 0) + (action.note?.chars ?? 0);
  const writing = letters ? clamp(0.25 + letters * 0.055, 0.45, 2.6) : 0;
  switch (action.move.do) {
    case 'box': return 0.5 + writing;
    case 'icon': return 1 + writing * 0.8;
    case 'sketch': return 1.5 + writing * 0.8;
    case 'plot': return 2 + writing * 0.5;
    case 'formula': return clamp(0.5 + action.move.latex.length * 0.03, 0.8, 2.4);
    default: return writing;
  }
};

/** How far into what is said (0..1) a thing on the board is mentioned, if it is. */
function cueOf(say: string, item: Item): number | null {
  const spoken = say.toLowerCase();
  for (const word of ('text' in item.move ? item.move.text ?? '' : '').toLowerCase().split(/[\s،,.:;!?؟()=+\-−→]+/)) {
    if (word.length < 3 && !/^\d+$/.test(word)) continue;
    const at = spoken.indexOf(word);
    if (at >= 0) return at / Math.max(1, spoken.length);
  }
  return null;
}

interface Page { items: Map<string, Item>; taken: Rect[]; title?: PageTitle }

/** Everything drawn up to this step, for `buildFilm` to keep where it is. */
export const drawnUpTo = (film: Film, index: number): Map<string, Item> => new Map(
  film.steps.slice(0, index + 1).flatMap(({ actions }) => actions.flatMap((action) => (action.type === 'item' ? [[action.key, action] as const] : []))),
);

export function buildFilm(steps: BoardStep[], dir: 'ltr' | 'rtl', shape: BoardShape = WIDE, settled: ReadonlyMap<string, Item> = new Map()): Film {
  const spots = shape === WIDE ? null : upright(buildFilm(steps, dir, WIDE), shape, settled);
  const pages = new Map<string, Page>();
  let pageId = '';
  const out: FilmStep[] = [];

  steps.forEach((step, index) => {
    const opensPage = !pageId || (step.kind === 'beat' && Boolean(step.page));
    if (opensPage) {
      const page: Page = { items: new Map(), taken: [] };
      if (step.kind === 'beat' && step.page) {
        const { size, small, lines, margin } = shape.title;
        let block = layoutText(step.page, size, shape.w - 2 * margin);
        if (block.lines.length > lines) block = layoutText(step.page, small, shape.w - 1.2 * margin);
        page.title = { ...block, underline: stroke(sketchUnderlinePath(Math.min(420, block.w * 0.8 + 40), `title-${step.id}`)) };
      }
      pages.set(step.id, page);
      pageId = step.id;
    }
    const page = pages.get(pageId)!;
    const actions: Action[] = [];
    const add = (action: Item | Connector | Mark | Erase, cue: number | null) => actions.push({ ...action, seconds: secondsOf(action), cue });
    const remove = (id: string, item: Item, key: string) => {
      page.items.delete(id);
      page.taken = page.taken.filter((rect) => rect !== item.rect);
      add({ type: 'erase', key, on: item }, null);
    };

    (step.kind === 'beat' ? step.draw : []).forEach((move, i) => {
      const key = `${step.id}-${i}`;
      if (move.do === 'arrow') {
        const [a, b] = [page.items.get(move.from), page.items.get(move.to)];
        if (a && b) add(connect(move, key, a, b, page.taken, shape), null);
        return;
      }
      if (move.do === 'mark' || move.do === 'erase') {
        const on = page.items.get(move.on);
        if (!on) return;
        if (move.do === 'mark') add(markOn(move, key, on), cueOf(step.say, on));
        else remove(move.on, on, key);
        return;
      }
      const before = move.id ? page.items.get(move.id) : undefined;
      if (before) remove(move.id!, before, `${key}-old`); // the same id again means "instead of"
      let item: Item | null = null;
      const spot = spots?.get(key);
      if (spot) {
        item = build(move, key, spot.base * spot.scale);
        if (item) {
          const { w, h } = item.rect;
          item.rect = within(spot.cx, spot.cy, w, h, shape.area);
          const others = [...page.items.values()].map((other) => other.rect);
          if (others.some((other) => overlap(item!.rect, other, 4))) item.rect = place(w, h, spot.at, others, dir === 'rtl', shape).rect;
        }
      }
      for (const scale of spots ? [] : [1, 0.84, 0.7]) {
        const tried = build(move, key, scale);
        if (!tried) break;
        const spot = place(tried.rect.w, tried.rect.h, move.at, page.taken, dir === 'rtl', shape);
        tried.rect = spot.rect;
        item = tried;
        if (spot.clash === 0) break;
      }
      if (!item) return;
      page.taken.push(item.rect);
      page.items.set(move.id ?? key, item);
      add(item, cueOf(step.say, item));
    });

    out.push({
      step, index, page: pageId, opensPage, actions,
      ...(page.title ? { title: page.title } : {}),
      ...(step.kind === 'ask' ? { card: askCard(step, shape) } : {}),
    });
  });
  return { steps: out, dir, shape };
}

/** Loads the fonts and typesets the formulas of one step, so it can be laid out and drawn at once. */
export async function prepareStep(step: BoardStep): Promise<void> {
  const texts = step.kind === 'ask'
    ? [step.question, ...step.options]
    : [step.page, ...step.draw.flatMap((move) => [
      'text' in move ? move.text : '', move.do === 'box' ? move.note : '', ...(move.do === 'plot' ? [move.x, move.y] : []),
    ])];
  const sample = ['noetixhub.com', ...texts].filter(Boolean).join(' ');
  const formulas = step.kind === 'beat' ? step.draw.flatMap((move) => (move.do === 'formula' ? [move.latex] : [])) : [];
  const ready = Promise.all([
    ...[500, 600, 700].map((weight) => document.fonts.load(handFont(40, weight), sample)),
    ...formulas.map(prepareMath),
  ]).catch(() => undefined);
  // A font or formula that will not load must not hold the lesson up.
  await Promise.race([ready, new Promise((resolve) => window.setTimeout(resolve, 5000))]);
}

// ─────────────────────────── timing ───────────────────────────

export interface Timeline { voiceAt: number; speech: number; spans: { start: number; end: number }[]; end: number }

export const TURN_SECONDS = 0.6;
export const TITLE_SECONDS = 0.8;
export const ASK_VOICE_AT = 0.45;
export const REACT_VOICE_AT = 0.3;
export const REACT_TAIL = 0.8;

/** Roughly how long a text takes to say, for a lesson without a voice. */
export const guessSpeech = (text: string): number => clamp(text.length / 14.5 + 0.5, 1.6, 40);

/** When everything in a beat happens, in seconds from its start at normal speed. */
export function timeBeat(film: FilmStep, speech: number, turns: boolean, turnsNext: boolean): Timeline {
  const voiceAt = turns ? TURN_SECONDS + 0.35 : film.opensPage ? 0.5 : 0.05;
  // The title of a new page is written first.
  const handFree = film.opensPage && film.title ? (turns ? TURN_SECONDS : 0) + TITLE_SECONDS + 0.15 : voiceAt + 0.1;
  const { actions, step } = film;
  const spoken = Math.max(0.6, speech);
  const natural = actions.reduce((sum, action) => sum + action.seconds, 0);
  const squeeze = natural > 0 ? clamp((spoken * 0.94) / natural, 0.45, 1) : 1;
  const lengths = actions.map((action) => action.seconds * squeeze);
  const spans: { start: number; end: number }[] = [];
  let free = handFree;
  actions.forEach((action, i) => {
    // A thing is drawn as it is mentioned; one that is not mentioned takes its turn.
    const start = Math.max(free, voiceAt + spoken * (action.cue ?? (i / actions.length) * 0.75) - 0.25);
    spans.push({ start, end: start + lengths[i]! });
    free = start + lengths[i]! + 0.06;
  });
  // Pulled forward where needed, so the hand is done when the voice is.
  let limit = voiceAt + spoken + 0.15;
  for (let i = spans.length - 1; i >= 0; i -= 1) {
    const start = Math.min(spans[i]!.start, limit - lengths[i]!);
    spans[i] = { start, end: start + lengths[i]! };
    limit = start - 0.03;
  }
  const early = spans.length ? Math.max(0, handFree - spans[0]!.start) : 0;
  for (const span of spans) { span.start += early; span.end += early; }
  const done = Math.max(voiceAt + speech, spans[spans.length - 1]?.end ?? 0);
  const say = step.say.trim();
  const pause = /[?؟？]["»”]?$/.test(say) ? 1.1 : /(…|\.\.\.)$/.test(say) ? 0.8 : 0.4;
  return { voiceAt, speech, spans, end: done + pause + (turnsNext ? 0.5 : 0) };
}

/** What is said once the student has chosen, or asked to be shown (no choice). */
export function reactionTo(step: AskStep, choice: number | null): string {
  const react = choice === null ? '' : choice === step.answer ? step.right : step.wrong;
  return [react, step.why].filter(Boolean).join(' ');
}
