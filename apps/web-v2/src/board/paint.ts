/** Paints one moment of the lesson on a canvas. The screen and the exported video use this same
 * code: what is downloaded is what was watched. Everything is in board units (film.shape). */
import {
  ICON_SIZE, PLAIN_MATH_FONT, PLOT, TITLE_SECONDS, TURN_SECONDS, handFont,
  type Action, type AskCard, type BoardShape, type Film, type FilmStep, type Item, type Rect, type Stroke, type TextBlock, type Timeline,
} from './film';
import { mathInk, plainFormula } from './math';
import { BOARD_PALETTE } from './sketch';
import type { AskStep, BoardColor, BoardTheme } from './types';

export interface Frame {
  index: number;
  /** Seconds into the step, at normal speed. Infinity: everything the step draws is there. */
  time: number;
  timeline: Timeline | null;
  /** The step that was on the board before this one, for the page turn. */
  from: number | null;
  /** A question that has been answered: the choice (null: shown without one) and how long ago. */
  reply?: { choice: number | null; time: number };
  /** Time left to think, 1 to 0 (exported video only). */
  countdown?: number;
  pen: boolean;
}

export const SURFACE: Record<BoardTheme, { bg: string; dot: string; ink: string; muted: string; card: string }> = {
  white: { bg: '#fcfaf4', dot: 'rgba(34,35,38,0.11)', ink: '#1e2024', muted: '#585b64', card: '#ffffff' },
  chalk: { bg: '#0b0c10', dot: 'rgba(255,255,255,0.08)', ink: '#f4f4f6', muted: '#a6a8b3', card: '#16181f' },
};

const clamp01 = (n: number) => (n <= 0 ? 0 : n >= 1 ? 1 : n);
const ease = (n: number) => { const k = clamp01(n); return k * k * (3 - 2 * k); };
const easeOut = (n: number) => 1 - (1 - clamp01(n)) ** 3;

type Ctx = CanvasRenderingContext2D;
interface Point { x: number; y: number }

// ─────────────────────────── the parts of a drawing, in the order the hand makes them ───────────────────────────

type Part = { from: number; to: number } & (
  | { kind: 'stroke'; stroke: Stroke; x: number; y: number; scale: number; width: number; alpha?: number }
  | { kind: 'text'; block: TextBlock; x: number; y: number; w: number; align: 'start' | 'center'; muted?: boolean; halo?: boolean }
  | { kind: 'math'; latex: string; rect: Rect }
  | { kind: 'fill'; rect: Rect; round: boolean }
);
type Piece = Part extends infer P ? (P extends unknown ? Omit<P, 'from' | 'to'> : never) : never;

const partsCache = new WeakMap<object, Part[]>();

/** Shares the time out over the strokes by their length, so the pen moves at one speed. */
function sequence(groups: { pieces: Piece[]; share: number }[]): Part[] {
  const parts: Part[] = [];
  const total = groups.reduce((sum, group) => sum + (group.pieces.length ? group.share : 0), 0) || 1;
  let at = 0;
  for (const { pieces, share } of groups) {
    const weigh = (piece: Piece) => (piece.kind === 'stroke' ? piece.stroke.length * piece.scale : 100);
    const weight = pieces.reduce((sum, piece) => sum + weigh(piece), 0) || 1;
    for (const piece of pieces) {
      const length = ((share / total) * weigh(piece)) / weight;
      parts.push({ ...piece, from: at, to: at + length } as Part);
      at += length;
    }
  }
  return parts;
}

function itemParts(item: Item, seconds: number): Part[] {
  const { rect, scale, move } = item;
  const strokes = (list: Stroke[], x: number, y: number, k: number, width: number): Piece[] =>
    list.map((s) => ({ kind: 'stroke', stroke: s, x, y, scale: k, width }));
  const captionAt = (y: number): Piece[] =>
    item.text ? [{ kind: 'text', block: item.text, x: rect.x, y, w: rect.w, align: 'center' }] : [];
  const drawing = (base: number, ...groups: { pieces: Piece[]; share: number }[]) => {
    const share = Math.min(0.95, base / Math.max(base, seconds));
    const last = groups.pop()!;
    return sequence([...groups.map((g) => ({ ...g, share: g.share * share })), { ...last, share: 1 - share + 0.0001 }]);
  };

  switch (move.do) {
    case 'box': {
      const noteHeight = item.note ? item.note.h + 4 : 0;
      const top = rect.y + (rect.h - item.text!.h - noteHeight) / 2;
      const words: Piece[] = captionAt(top);
      if (item.note) words.push({ kind: 'text', block: item.note, x: rect.x, y: top + item.text!.h + 4, w: rect.w, align: 'center', muted: true });
      return [
        { kind: 'fill', rect, round: move.shape === 'circle', from: 0, to: 0.3 },
        ...drawing(0.5, { pieces: strokes(item.strokes, rect.x, rect.y, 1, 2.6), share: 1 }, { pieces: words, share: 1 }),
      ];
    }
    case 'icon': {
      const size = ICON_SIZE * scale;
      return drawing(1,
        { pieces: strokes(item.strokes, rect.x + (rect.w - size) / 2, rect.y, size / 24, 3.2), share: 1 },
        { pieces: captionAt(rect.y + size + 6), share: 1 });
    }
    case 'sketch': {
      const { bounds, fit, w } = item.sketch!;
      const x = rect.x + (rect.w - w) / 2 + 5 - bounds.x * fit;
      const y = rect.y + 5 - bounds.y * fit;
      return drawing(1.5,
        { pieces: strokes(item.strokes, x, y, fit, 3.2), share: 1 },
        { pieces: captionAt(rect.y + bounds.h * fit + 16), share: 1 });
    }
    case 'plot': {
      const { axes, curve, x, y } = item.plot!;
      const top = rect.y + (y?.h ?? 0);
      const bottom = top + PLOT.h * scale;
      const labels: Piece[] = [];
      if (y) labels.push({ kind: 'text', block: y, x: rect.x, y: rect.y, w: rect.w, align: 'start', muted: true });
      if (x) labels.push({ kind: 'text', block: x, x: rect.x, y: bottom + 4, w: rect.w, align: 'center', muted: true });
      return drawing(2,
        { pieces: strokes(axes, rect.x, top, 1, 2.2).map((piece) => ({ ...piece, alpha: 0.7 }) as Piece), share: 0.32 },
        { pieces: labels, share: 0.18 },
        { pieces: strokes([curve], rect.x, top, 1, 4), share: 0.5 },
        { pieces: captionAt(bottom + 8 + (x?.h ?? 0)), share: 1 });
    }
    case 'formula':
      return [{ kind: 'math', latex: move.latex, rect, from: 0, to: 1 }];
    default:
      return item.text ? [{ kind: 'text', block: item.text, x: rect.x + 4, y: rect.y, w: rect.w - 8, align: 'start', from: 0, to: 1 }] : [];
  }
}

function partsOf(action: Action): Part[] {
  let parts = partsCache.get(action);
  if (parts) return parts;
  if (action.type === 'item') parts = itemParts(action, action.seconds);
  else if (action.type === 'arrow') {
    const line = (stroke: Stroke): Piece => ({ kind: 'stroke', stroke, x: 0, y: 0, scale: 1, width: 3 });
    const { text, at } = action;
    parts = sequence([
      { pieces: [line(action.shaft)], share: 0.5 },
      { pieces: [line(action.head)], share: 0.12 },
      { pieces: text ? [{ kind: 'text', block: text, x: at.x - text.w / 2, y: at.y - text.h / 2, w: text.w, align: 'center', halo: true }] : [], share: 0.38 },
    ]);
  } else if (action.type === 'mark') {
    const { how, origin, on } = action;
    const look = how === 'highlight' ? { width: Math.min(46, on.rect.h * 0.75), alpha: 0.3 } : { width: how === 'check' ? 4.5 : 3.6 };
    parts = sequence([{
      pieces: action.strokes.map((stroke) => ({ kind: 'stroke', stroke, x: origin.x, y: origin.y, scale: how === 'check' ? 1.7 : 1, ...look })),
      share: 1,
    }]);
  } else parts = [];
  partsCache.set(action, parts);
  return parts;
}

// ─────────────────────────── drawing a part ───────────────────────────

function drawStroke(ctx: Ctx, stroke: Stroke, done: number): void {
  if (done <= 0) return;
  ctx.setLineDash(done >= 1 ? [] : [stroke.length * done, stroke.length + 20]);
  ctx.stroke(stroke.path);
}

const lineX = (block: TextBlock, width: number, x: number, w: number, align: 'start' | 'center') =>
  align === 'center' ? x + (w - width) / 2 : block.rtl ? x + w - width : x;

/** Text appears as if written: the line is uncovered from its first letter on. */
function drawText(ctx: Ctx, block: TextBlock, x: number, y: number, w: number, align: 'start' | 'center', done: number, halo?: string): void {
  if (done <= 0) return;
  ctx.save();
  ctx.font = block.font;
  ctx.direction = block.rtl ? 'rtl' : 'ltr';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const total = block.w && block.lines.reduce((sum, line) => sum + line.width, 0);
  let left = total * done;
  block.lines.forEach((line, i) => {
    if (left <= 0) return;
    const part = Math.min(1, left / Math.max(1, line.width));
    left -= line.width;
    const lx = lineX(block, line.width, x, w, align);
    const cy = y + block.lineHeight * (i + 0.5);
    ctx.save();
    if (part < 1) {
      const shown = line.width * part;
      ctx.beginPath();
      ctx.rect(block.rtl ? lx + line.width - shown : lx - 12, cy - block.lineHeight, shown + 12, block.lineHeight * 2);
      ctx.clip();
    }
    if (halo) {
      ctx.strokeStyle = halo;
      ctx.lineWidth = 9;
      ctx.lineJoin = 'round';
      ctx.strokeText(line.text, lx, cy);
    }
    ctx.fillText(line.text, lx, cy);
    ctx.restore();
  });
  ctx.restore();
}

function drawMath(ctx: Ctx, latex: string, rect: Rect, color: string, done: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y - 4, rect.w * done, rect.h + 8);
  ctx.clip();
  const ink = mathInk(latex, color);
  if (ink) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(ink, rect.x, rect.y, rect.w, rect.h);
  } else {
    ctx.fillStyle = color;
    ctx.font = PLAIN_MATH_FONT;
    ctx.direction = 'ltr';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(plainFormula(latex), rect.x, rect.y + rect.h / 2, rect.w);
  }
  ctx.restore();
}

function drawAction(ctx: Ctx, action: Action, done: number, theme: BoardTheme): void {
  if (action.type === 'erase' || done <= 0) return;
  const color: BoardColor = action.color;
  const tone = BOARD_PALETTE[theme][color];
  for (const part of partsOf(action)) {
    const k = clamp01((done - part.from) / Math.max(0.0001, part.to - part.from));
    if (k <= 0) continue;
    if (part.kind === 'text') {
      ctx.fillStyle = part.muted ? SURFACE[theme].muted : tone.ink;
      drawText(ctx, part.block, part.x, part.y, part.w, part.align, k, part.halo ? SURFACE[theme].bg : undefined);
    } else if (part.kind === 'math') {
      drawMath(ctx, part.latex, part.rect, tone.ink, k);
    } else if (part.kind === 'fill') {
      const { x, y, w, h } = part.rect;
      ctx.save();
      ctx.globalAlpha *= k;
      ctx.fillStyle = tone.soft;
      ctx.beginPath();
      if (part.round) ctx.ellipse(x + w / 2, y + h / 2, w / 2 - 5, h / 2 - 5, 0, 0, Math.PI * 2);
      else ctx.roundRect(x + 4, y + 4, w - 8, h - 8, 16);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.save();
      ctx.globalAlpha *= part.alpha ?? 1;
      ctx.strokeStyle = tone.stroke;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.translate(part.x, part.y);
      ctx.scale(part.scale, part.scale);
      ctx.lineWidth = part.width / part.scale;
      drawStroke(ctx, part.stroke, k);
      ctx.restore();
    }
  }
}

/** Where the tip of the pen is while this is being drawn. */
function tipOf(action: Action, done: number): Point {
  if (action.type === 'erase') {
    const { x, y, w, h } = action.on.rect;
    return { x: x + w * (0.5 + 0.4 * Math.sin(done * Math.PI * 5)), y: y + h * done };
  }
  const parts = partsOf(action).filter((part): part is Exclude<Part, { kind: 'fill' }> => part.kind !== 'fill');
  const part = parts.find((p) => done < p.to) ?? parts[parts.length - 1];
  if (!part) return { x: 0, y: 0 };
  const k = clamp01((done - part.from) / Math.max(0.0001, part.to - part.from));
  if (part.kind === 'stroke') {
    const p = part.stroke.pointAt(part.stroke.length * k);
    return { x: part.x + p.x * part.scale, y: part.y + p.y * part.scale };
  }
  if (part.kind === 'text') return textTip(part.block, part.x, part.y, part.w, part.align, k);
  return { x: part.rect.x + part.rect.w * k, y: part.rect.y + part.rect.h * (0.55 + 0.12 * Math.sin(k * 40)) };
}

function textTip(block: TextBlock, x: number, y: number, w: number, align: 'start' | 'center', done: number): Point {
  let left = block.lines.reduce((sum, line) => sum + line.width, 0) * done;
  for (let i = 0; i < block.lines.length; i += 1) {
    const line = block.lines[i]!;
    if (left <= line.width || i === block.lines.length - 1) {
      const lx = lineX(block, line.width, x, w, align);
      const along = Math.min(left, line.width);
      return { x: block.rtl ? lx + line.width - along : lx + along, y: y + block.lineHeight * (i + 0.6 + 0.1 * Math.sin(along / 7)) };
    }
    left -= line.width;
  }
  return { x, y };
}

// ─────────────────────────── the board ───────────────────────────

const surfaces = new Map<string, HTMLCanvasElement>();
/** Written in the corner, so a shared video or PDF says where it came from. */
export const SIGNATURE = 'noetixhub.com';
let handReady = false;

function drawSurface(ctx: Ctx, theme: BoardTheme, shape: BoardShape): void {
  const { w, h, sign } = shape;
  const scale = ctx.getTransform().a || 1;
  handReady ||= document.fonts.check(handFont(24), SIGNATURE);
  const key = `${theme}|${w}x${h}|${scale.toFixed(3)}|${handReady}`;
  let canvas = surfaces.get(key);
  if (!canvas) {
    if (surfaces.size > 6) surfaces.clear();
    canvas = document.createElement('canvas');
    canvas.width = Math.ceil(w * scale);
    canvas.height = Math.ceil(h * scale);
    const c = canvas.getContext('2d')!;
    c.scale(scale, scale);
    c.fillStyle = SURFACE[theme].bg;
    c.fillRect(0, 0, w + 2, h + 2);
    c.fillStyle = SURFACE[theme].dot;
    for (let x = 19; x < w; x += 26) {
      for (let y = 18; y < h; y += 26) {
        c.beginPath();
        c.arc(x, y, 1.2, 0, Math.PI * 2);
        c.fill();
      }
    }
    c.fillStyle = SURFACE[theme].ink;
    c.globalAlpha = 0.55;
    c.font = handFont(sign.size);
    c.textAlign = sign.align;
    c.textBaseline = 'alphabetic';
    c.fillText(SIGNATURE, sign.x, sign.y);
    surfaces.set(key, canvas);
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(canvas, 0, 0);
  ctx.restore();
}

const progress = (time: number, span: { start: number; end: number } | undefined): number =>
  time === Infinity ? 1 : span ? clamp01((time - span.start) / Math.max(0.01, span.end - span.start)) : 0;

const titleAt = (frame: Frame): number => (frame.from === null ? 0.1 : TURN_SECONDS + 0.05);

/** Everything on the page of step `index`, with that step drawn up to `time`. */
function drawPage(ctx: Ctx, film: Film, frame: Frame, theme: BoardTheme): void {
  const current = film.steps[frame.index]!;
  const steps = film.steps.filter((step) => step.page === current.page && step.index <= frame.index);
  const doneOf = (step: FilmStep, i: number) => (step === current ? progress(frame.time, frame.timeline?.spans[i]) : 1);

  // What has been wiped, or is being wiped, takes its arrows and marks with it.
  const wiped = new Map<string, number>();
  for (const step of steps) {
    step.actions.forEach((action, i) => {
      if (action.type === 'erase') wiped.set(action.on.key, doneOf(step, i));
    });
  }
  const left = (action: Action): number => {
    const on = action.type === 'item' ? [action] : action.type === 'arrow' ? action.ends : action.type === 'mark' ? [action.on] : [];
    return 1 - ease(Math.max(0, ...on.map((item) => wiped.get(item.key) ?? 0)));
  };

  const { title } = current;
  const { w: boardW } = film.shape;
  if (title) {
    const done = current.opensPage && frame.time !== Infinity ? clamp01((frame.time - titleAt(frame)) / TITLE_SECONDS) : 1;
    ctx.fillStyle = SURFACE[theme].ink;
    const y = film.shape.title.y - title.h / 2;
    drawText(ctx, title, 0, y, boardW, 'center', clamp01(done / 0.75));
    const width = Math.min(420, title.w * 0.8 + 40);
    ctx.save();
    ctx.strokeStyle = BOARD_PALETTE[theme].blue.stroke;
    ctx.lineWidth = 3.4;
    ctx.lineCap = 'round';
    if (title.rtl) { ctx.translate(boardW / 2 + width / 2, y + title.h - 4); ctx.scale(-1, 1); } else ctx.translate(boardW / 2 - width / 2, y + title.h - 4);
    drawStroke(ctx, title.underline, clamp01((done - 0.72) / 0.28));
    ctx.restore();
  }

  for (const step of steps) {
    step.actions.forEach((action, i) => {
      const alpha = left(action);
      if (alpha <= 0) return;
      ctx.save();
      ctx.globalAlpha *= alpha;
      drawAction(ctx, action, doneOf(step, i), theme);
      ctx.restore();
    });
  }
}

/** The pen: on the line being drawn, gliding to the next one shortly before it starts. */
function drawPen(ctx: Ctx, film: Film, frame: Frame, theme: BoardTheme): void {
  const step = film.steps[frame.index]!;
  const { timeline, time } = frame;
  if (!timeline || !Number.isFinite(time)) return;
  const stops: { start: number; end: number; tip: (k: number) => Point; color: BoardColor; wipe?: boolean }[] = step.actions.map((action, i) => ({
    start: timeline.spans[i]!.start, end: timeline.spans[i]!.end, tip: (k) => tipOf(action, k),
    color: action.type === 'erase' ? 'ink' : action.color, wipe: action.type === 'erase',
  }));
  if (step.opensPage && step.title) {
    const { title } = step;
    const start = titleAt(frame);
    stops.unshift({ start, end: start + TITLE_SECONDS, color: 'blue', tip: (k) => textTip(title, 0, film.shape.title.y - title.h / 2, film.shape.w, 'center', clamp01(k / 0.75)) });
  }
  if (!stops.length) return;
  const glide = 0.3;
  const i = stops.findIndex((stop) => time < stop.end);
  const stop = stops[i === -1 ? stops.length - 1 : i]!;
  const before = i > 0 ? stops[i - 1] : undefined;
  let point: Point;
  let alpha = 1;
  if (i === -1) {
    point = stop.tip(1);
    alpha = 1 - clamp01((time - stop.end - 0.15) / 0.3);
  } else if (time >= stop.start) {
    point = stop.tip((time - stop.start) / Math.max(0.01, stop.end - stop.start));
  } else {
    const target = stop.tip(0);
    if (before) {
      const origin = before.tip(1);
      const k = ease(1 - (stop.start - time) / Math.min(glide, Math.max(0.01, stop.start - before.end)));
      point = { x: origin.x + (target.x - origin.x) * k, y: origin.y + (target.y - origin.y) * k - Math.sin(k * Math.PI) * 14 };
      // Out of the way while the tutor only talks.
      const gap = stop.start - before.end;
      if (gap > 1.2) alpha = Math.max(1 - clamp01((time - before.end - 0.15) / 0.3), 1 - clamp01((stop.start - time - 0.1) / 0.3));
    } else {
      point = target;
      alpha = 1 - clamp01((stop.start - time) / 0.25);
    }
  }
  if (alpha <= 0) return;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(point.x, point.y);
  ctx.shadowColor = 'rgba(0,0,0,0.25)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  if (stop.wipe) {
    ctx.rotate(-0.15);
    ctx.fillStyle = '#6b7280';
    ctx.beginPath(); ctx.roundRect(-34, -22, 68, 36, 7); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#e5e7eb';
    ctx.beginPath(); ctx.roundRect(-34, 4, 68, 12, 4); ctx.fill();
  } else {
    ctx.rotate(0.62);
    const ink = BOARD_PALETTE[theme][stop.color].stroke;
    if (theme === 'chalk') {
      ctx.fillStyle = ink;
      ctx.beginPath(); ctx.roundRect(-7, -58, 14, 58, 5); ctx.fill();
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.roundRect(-9, -74, 18, 56, 5); ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = 'rgba(30,32,36,0.55)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = ink;
      ctx.beginPath(); ctx.roundRect(-9, -74, 18, 18, 5); ctx.fill();
      ctx.fillStyle = '#d7dae0';
      ctx.beginPath(); ctx.moveTo(-8, -18); ctx.lineTo(8, -18); ctx.lineTo(4, -7); ctx.lineTo(-4, -7); ctx.closePath(); ctx.fill();
      ctx.fillStyle = ink;
      ctx.beginPath(); ctx.moveTo(-4, -7); ctx.lineTo(4, -7); ctx.lineTo(0, 1); ctx.closePath(); ctx.fill();
    }
  }
  ctx.restore();
}

/** The question the lesson is waiting on, over the dimmed board. */
function drawCard(ctx: Ctx, card: AskCard, step: AskStep, frame: Frame, theme: BoardTheme, alpha: number, shape: BoardShape): void {
  const surface = SURFACE[theme];
  const palette = BOARD_PALETTE[theme];
  const time = frame.time;
  const shown = easeOut(time / 0.45) * alpha;
  if (shown <= 0) return;
  ctx.save();
  ctx.globalAlpha = 0.72 * shown;
  ctx.fillStyle = surface.bg;
  ctx.fillRect(0, 0, shape.w, shape.h);
  ctx.globalAlpha = shown;
  ctx.translate(0, (1 - shown) * 26);

  const { rect } = card;
  ctx.save();
  ctx.shadowColor = 'rgba(15,23,42,0.18)';
  ctx.shadowBlur = 34;
  ctx.shadowOffsetY = 12;
  ctx.fillStyle = surface.card;
  ctx.beginPath(); ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 26); ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.translate(rect.x, rect.y);
  ctx.strokeStyle = palette.blue.stroke;
  ctx.lineWidth = 2.8;
  for (const stroke of card.strokes) drawStroke(ctx, stroke, clamp01((time - 0.1) / 0.7));
  ctx.restore();

  ctx.fillStyle = surface.ink;
  drawText(ctx, card.question, rect.x + 55, rect.y + 36, rect.w - 110, 'center', clamp01((time - 0.3) / 0.9));

  const { reply } = frame;
  const revealed = reply ? ease(reply.time / 0.35) : 0;
  card.options.forEach((option, i) => {
    const appear = easeOut((time - 0.75 - i * 0.14) / 0.35);
    if (appear <= 0) return;
    const right = i === step.answer;
    const chosen = reply?.choice === i;
    const tone = right ? palette.green : chosen ? palette.rose : palette.ink;
    const { x, y, w, h } = option.rect;
    ctx.save();
    ctx.globalAlpha *= appear * (reply && !right && !chosen ? 1 - 0.55 * revealed : 1);
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 16);
    ctx.fillStyle = palette.ink.soft;
    ctx.fill();
    if (reply && (right || chosen)) {
      ctx.save(); ctx.globalAlpha *= revealed; ctx.fillStyle = tone.soft; ctx.fill(); ctx.restore();
    }
    ctx.strokeStyle = reply && (right || chosen) ? tone.stroke : palette.ink.stroke;
    ctx.lineWidth = reply && (right || chosen) ? 3 : 1.6;
    if (!(reply && (right || chosen))) ctx.globalAlpha *= 0.55;
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.globalAlpha *= appear * (reply && !right && !chosen ? 1 - 0.55 * revealed : 1);
    ctx.fillStyle = reply && (right || chosen) ? tone.ink : surface.ink;
    drawText(ctx, option.text, x + 40, y + (h - option.text.h) / 2, w - 80, 'start', 1);
    if (reply && (right || chosen)) {
      // The tick or cross sits where the line of text ends.
      ctx.translate(option.text.rtl ? x + 26 : x + w - 26, y + h / 2);
      ctx.strokeStyle = tone.stroke;
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const k = clamp01(reply.time / 0.4);
      const line = new Path2D(right ? 'M -9 1 L -2 9 L 11 -9' : 'M -8 -8 L 8 8 M 8 -8 L -8 8');
      ctx.setLineDash([46 * k, 60]);
      ctx.stroke(line);
    }
    ctx.restore();
  });

  if (frame.countdown !== undefined && !reply) {
    ctx.fillStyle = palette.blue.stroke;
    ctx.beginPath();
    const width = (rect.w - 110) * clamp01(frame.countdown);
    ctx.roundRect(rect.x + (rect.w - width) / 2, rect.y + rect.h - 20, Math.max(1, width), 5, 2.5);
    ctx.fill();
  }
  ctx.restore();
}

/** Paints the whole board. The context must already be scaled to board units. */
export function paintBoard(ctx: Ctx, film: Film, frame: Frame | null, theme: BoardTheme, replies?: ReadonlyMap<string, number | null>): void {
  drawSurface(ctx, theme, film.shape);
  const current = frame && film.steps[frame.index];
  if (!frame || !current) return;
  const before = frame.from === null ? undefined : film.steps[frame.from];
  const settled = (step: FilmStep): Frame => ({
    index: step.index, time: Infinity, timeline: null, from: null, pen: false,
    ...(step.step.kind === 'ask' ? { reply: { choice: replies?.get(step.step.id) ?? null, time: 9 } } : {}),
  });
  const draw = (at: Frame, shift: number, cardAlpha: number) => {
    const step = film.steps[at.index]!;
    ctx.save();
    ctx.translate(shift, 0);
    drawPage(ctx, film, at, theme);
    if (step.card && step.step.kind === 'ask') drawCard(ctx, step.card, step.step, at, theme, cardAlpha, film.shape);
    ctx.restore();
  };

  const turning = before && before.page !== current.page && frame.time < TURN_SECONDS;
  if (turning) {
    const side = film.dir === 'rtl' ? -1 : 1;
    const k = ease(frame.time / TURN_SECONDS);
    draw(settled(before), -side * film.shape.w * k, 1);
    draw(frame, side * film.shape.w * (1 - k), 1);
  } else {
    draw(frame, 0, 1);
    // A question on the same page leaves as the lesson goes on.
    if (before?.card && before.step.kind === 'ask' && before.page === current.page && before.index !== current.index && frame.time < 0.35) {
      drawCard(ctx, before.card, before.step, settled(before), theme, 1 - ease(frame.time / 0.35), film.shape);
    }
  }
  if (frame.pen && !turning && current.step.kind === 'beat') drawPen(ctx, film, frame, theme);
}

/** Whether anything on the board is changing at this moment; a video can hold the picture otherwise. */
export function isMoving(film: Film, frame: Frame): boolean {
  const step = film.steps[frame.index]!;
  if (step.step.kind === 'ask') return frame.reply ? frame.reply.time < 0.6 : frame.time < 2 || frame.countdown !== undefined;
  if (frame.time < (step.opensPage ? titleAt(frame) + TITLE_SECONDS + 0.5 : TURN_SECONDS + 0.1)) return true;
  // The pen glides in shortly before a line and leaves shortly after it.
  return (frame.timeline?.spans ?? []).some(({ start, end }) => frame.time > start - 0.5 && frame.time < end + 0.55);
}

/** Every page as it looks when it is finished, for printing. */
export function finishedPages(film: Film): Frame[] {
  const last = new Map<string, number>();
  for (const step of film.steps) if (step.step.kind === 'beat') last.set(step.page, step.index);
  return [...last.values()].map((index) => ({ index, time: Infinity, timeline: null, from: null, pen: false }));
}
