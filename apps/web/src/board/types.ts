export type BoardColor = 'ink' | 'blue' | 'violet' | 'teal' | 'amber' | 'rose' | 'green';
export type BoardStyle = 'simple' | 'structured' | 'exam';
export type BoardTheme = 'white' | 'chalk';
export type BoardSourcePoint = { t?: number; p?: number } | null;

export interface BoardMeta {
  title: string;
  subtitle: string;
  language: string;
  dir: 'ltr' | 'rtl';
  style: BoardStyle;
  /** Who teaches it (the server's id of a voice). */
  voice: string | null;
  sourceType: 'youtube' | 'pdf' | 'webpage';
  sourceId: string;
  sourceTitle: string;
  /** Set when the plan keeps the lesson; without it the lesson lives only in this page. */
  boardId: string | null;
}

/** Centre of a thing on the board, in percent of its width and height. */
export type BoardPoint = [number, number];

interface BaseMove {
  id?: string;
  at?: BoardPoint;
  color?: BoardColor;
}

/** One move of the tutor's hand. The backend checks the same shapes (app/services/whiteboard.py). */
export type DrawMove = BaseMove &
  (
    | { do: 'write'; text: string; size: 's' | 'm' | 'l' }
    | { do: 'box'; text: string; note?: string; shape?: 'circle' }
    | { do: 'icon'; name: string; text?: string }
    | { do: 'formula'; latex: string }
    | { do: 'sketch'; path: string; text?: string }
    | { do: 'plot'; points: [number, number][]; x?: string; y?: string; text?: string }
    | { do: 'arrow'; from: string; to: string; text?: string }
    | { do: 'mark'; on: string; how: 'circle' | 'underline' | 'highlight' | 'cross' | 'check' }
    | { do: 'erase'; on: string }
  );

interface BaseStep {
  id: string;
  say: string;
  /** The server speaks only what comes with a key from it: of `say`, and of the ways to react. */
  voice?: Partial<Record<'say' | 'right' | 'wrong' | 'why', string>>;
  src?: BoardSourcePoint;
}

/** What the tutor says in one breath, and what is drawn meanwhile. */
export interface BeatStep extends BaseStep {
  kind: 'beat';
  page?: string;
  draw: DrawMove[];
}

/** A question the lesson waits for. */
export interface AskStep extends BaseStep {
  kind: 'ask';
  question: string;
  options: string[];
  answer: number;
  right: string;
  wrong: string;
  why: string;
}

export type BoardStep = BeatStep | AskStep;

const COLORS = new Set<string>(['ink', 'blue', 'violet', 'teal', 'amber', 'rose', 'green']);
const MOVES = new Set<string>(['write', 'box', 'icon', 'formula', 'sketch', 'plot', 'arrow', 'mark', 'erase']);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

const sourceOf = (v: unknown): BoardSourcePoint => {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.t === 'number') return { t: o.t };
  if (typeof o.p === 'number') return { p: o.p };
  return null;
};

export function readBoardMeta(raw: unknown): BoardMeta {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    title: str(v.title) || 'Whiteboard Lesson',
    subtitle: str(v.subtitle),
    language: str(v.language) || 'en',
    dir: v.dir === 'rtl' ? 'rtl' : 'ltr',
    style: v.style === 'simple' || v.style === 'exam' ? v.style : 'structured',
    voice: str(v.voice) || null,
    sourceType: v.source_type === 'pdf' || v.source_type === 'webpage' ? v.source_type : 'youtube',
    sourceId: str(v.source_id),
    sourceTitle: str(v.source_title),
    boardId: str(v.board_id) || null,
  };
}

function readMove(raw: unknown): DrawMove | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Record<string, unknown>;
  // The server has checked the shape; a move this version does not know is skipped.
  if (!MOVES.has(str(v.do))) return null;
  const move = { ...v } as Record<string, unknown>;
  if (!COLORS.has(str(v.color))) delete move.color;
  return move as unknown as DrawMove;
}

export function readBoardStep(raw: unknown): BoardStep | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Record<string, unknown>;
  const id = str(v.id);
  const say = str(v.say);
  if (!id || !say) return null;
  const src = sourceOf(v.src);
  const base: BaseStep = { id, say, ...(src ? { src } : {}), ...(v.voice && typeof v.voice === 'object' ? { voice: v.voice } : {}) };
  if (v.kind === 'beat') {
    const draw = (Array.isArray(v.draw) ? v.draw : []).map(readMove).filter((m): m is DrawMove => m !== null);
    return { ...base, kind: 'beat', draw, ...(str(v.page) ? { page: str(v.page) } : {}) };
  }
  if (v.kind === 'ask') {
    const options = (Array.isArray(v.options) ? v.options : []).map(str);
    const answer = typeof v.answer === 'number' ? v.answer : -1;
    if (options.length < 2 || !options.every(Boolean) || !(answer in options)) return null;
    return { ...base, kind: 'ask', question: str(v.question), options, answer, right: str(v.right), wrong: str(v.wrong), why: str(v.why) };
  }
  return null;
}
