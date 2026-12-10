import { BRAND_MAX, newSlideId, replaceInDeck, setField, type Deck, type FindOptions, type Slide, type ThemeId } from '@noetix/slides';

/** The editor's deck with its undo history. Every change goes through here, so Ctrl+Z covers all of them. */
export interface EditorState {
  deck: Deck;
  past: Deck[];
  future: Deck[];
  selected: number;
}

export type EditorAction =
  | { type: 'load'; deck: Deck }
  | { type: 'select'; index: number }
  | { type: 'field'; index: number; path: string; value: string }
  | { type: 'rename'; title: string }
  | { type: 'theme'; theme: ThemeId }
  | { type: 'brand'; brand: string | undefined }
  | { type: 'replace-all'; query: string; replacement: string; options: FindOptions }
  | { type: 'replace-slide'; index: number; slide: Slide }
  | { type: 'move'; index: number; to: number }
  | { type: 'duplicate'; index: number }
  | { type: 'delete'; index: number }
  | { type: 'undo' }
  | { type: 'redo' };

const HISTORY = 100;

export const initialEditorState = (deck: Deck): EditorState => ({ deck, past: [], future: [], selected: 0 });

function commit(state: EditorState, deck: Deck, selected = state.selected): EditorState {
  if (deck === state.deck) return state;
  return {
    deck,
    past: [...state.past, state.deck].slice(-HISTORY),
    future: [],
    selected: Math.min(Math.max(0, selected), deck.slides.length - 1),
  };
}

const withSlides = (deck: Deck, slides: Slide[]): Deck => ({ ...deck, slides });

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  const { deck } = state;
  switch (action.type) {
    case 'load':
      return { deck: action.deck, past: [], future: [], selected: Math.min(state.selected, action.deck.slides.length - 1) };
    case 'select':
      return { ...state, selected: Math.min(Math.max(0, action.index), deck.slides.length - 1) };
    case 'field': {
      const slide = deck.slides[action.index];
      if (!slide) return state;
      const next = setField(slide, action.path, action.value);
      if (JSON.stringify(next) === JSON.stringify(slide)) return state;
      return commit(state, withSlides(deck, deck.slides.map((item, at) => (at === action.index ? next : item))), action.index);
    }
    case 'rename': {
      const title = action.title.replace(/\s+/g, ' ').trim();
      return title && title !== deck.title ? commit(state, { ...deck, title }) : state;
    }
    case 'theme':
      return action.theme === deck.theme ? state : commit(state, { ...deck, theme: action.theme });
    case 'brand': {
      // undefined brings the default Noetix tag back; "" removes the tag; other text replaces it.
      const brand = action.brand === undefined ? undefined : action.brand.replace(/\s+/g, ' ').trim().slice(0, BRAND_MAX);
      if (brand === deck.labels.brand) return state;
      const { brand: _previous, ...rest } = deck.labels;
      return commit(state, { ...deck, labels: brand === undefined ? rest : { ...rest, brand } });
    }
    case 'replace-all': {
      const next = replaceInDeck(deck, action.query, action.replacement, action.options);
      return JSON.stringify(next) === JSON.stringify(deck) ? state : commit(state, next);
    }
    case 'replace-slide': {
      if (!deck.slides[action.index]) return state;
      return commit(state, withSlides(deck, deck.slides.map((item, at) => (at === action.index ? action.slide : item))), action.index);
    }
    case 'move': {
      const { index, to } = action;
      if (to < 0 || to >= deck.slides.length || to === index) return state;
      const slides = [...deck.slides];
      const [moved] = slides.splice(index, 1);
      slides.splice(to, 0, moved!);
      return commit(state, withSlides(deck, slides), to);
    }
    case 'duplicate': {
      const slide = deck.slides[action.index];
      if (!slide || deck.slides.length >= 30) return state;
      const copy = { ...(JSON.parse(JSON.stringify(slide)) as Slide), id: newSlideId() };
      const slides = [...deck.slides];
      slides.splice(action.index + 1, 0, copy);
      return commit(state, withSlides(deck, slides), action.index + 1);
    }
    case 'delete': {
      if (deck.slides.length <= 1) return state;
      return commit(state, withSlides(deck, deck.slides.filter((_, at) => at !== action.index)), Math.min(action.index, deck.slides.length - 2));
    }
    case 'undo': {
      const previous = state.past[state.past.length - 1];
      if (!previous) return state;
      return { deck: previous, past: state.past.slice(0, -1), future: [deck, ...state.future], selected: Math.min(state.selected, previous.slides.length - 1) };
    }
    case 'redo': {
      const next = state.future[0];
      if (!next) return state;
      return { deck: next, past: [...state.past, deck], future: state.future.slice(1), selected: Math.min(state.selected, next.slides.length - 1) };
    }
  }
}
