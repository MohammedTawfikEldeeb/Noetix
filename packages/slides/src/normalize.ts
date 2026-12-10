import {
  COUNTS,
  DEFAULT_THEME,
  isAccent,
  isLogoData,
  SCHEMA_VERSION,
  directionFor,
  isIcon,
  isTheme,
  newSlideId,
  type Card,
  type Deck,
  type Slide,
  type SlideSource,
} from './schema';

/**
 * Brings a deck read from the API or local storage into the exact shape the renderer and the
 * editor expect, so a malformed field can never break the page. Text is never cut here:
 * the server trims generated text, and edits may run long (the auto-fit and the editor's
 * warning handle that). Slides whose layout is unknown are dropped.
 */

type Loose = Record<string, unknown>;
const isObject = (value: unknown): value is Loose => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');
const optStr = (value: unknown): string | undefined => {
  const text = str(value);
  return text ? text : undefined;
};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const strings = (value: unknown, max: number): string[] => list(value).map(str).filter((text) => text.trim() !== '').slice(0, max);

function source(value: unknown): SlideSource | undefined {
  if (!isObject(value)) return undefined;
  if (typeof value.t === 'number' && Number.isFinite(value.t) && value.t >= 0) return { t: Math.floor(value.t) };
  if (typeof value.p === 'number' && Number.isInteger(value.p) && value.p >= 1) return { p: value.p };
  return undefined;
}

function withBase<T extends Slide>(raw: Loose, slide: T): T {
  const src = source(raw.src);
  const notes = optStr(raw.notes);
  return { ...slide, ...(src ? { src } : {}), ...(notes ? { notes } : {}) };
}

export function normalizeSlide(raw: unknown): Slide | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id) || newSlideId();
  switch (raw.layout) {
    case 'cover':
      return withBase(raw, { id, layout: 'cover', kicker: str(raw.kicker), title: str(raw.title), subtitle: str(raw.subtitle) });
    case 'section': {
      const subtitle = optStr(raw.subtitle);
      return withBase(raw, { id, layout: 'section', number: str(raw.number), title: str(raw.title), ...(subtitle ? { subtitle } : {}) });
    }
    case 'bullets':
      return withBase(raw, {
        id, layout: 'bullets', title: str(raw.title),
        bullets: list(raw.bullets).filter(isObject).map((item) => {
          const src = source(item.src);
          return { text: str(item.text), ...(src ? { src } : {}) };
        }).slice(0, COUNTS.bullets[1]),
      });
    case 'stat':
      return withBase(raw, { id, layout: 'stat', value: str(raw.value), label: str(raw.label), context: str(raw.context) });
    case 'quote': {
      const speaker = optStr(raw.speaker);
      return withBase(raw, { id, layout: 'quote', quote: str(raw.quote), ...(speaker ? { speaker } : {}) });
    }
    case 'cards':
      return withBase(raw, {
        id, layout: 'cards', title: str(raw.title),
        cards: list(raw.cards).filter(isObject).map((item): Card => {
          const src = source(item.src);
          return { icon: isIcon(item.icon) ? item.icon : 'sparkles', heading: str(item.heading), text: str(item.text), ...(src ? { src } : {}) };
        }).slice(0, COUNTS.cards[1]),
      });
    case 'code': {
      const terminal = strings(raw.terminal, COUNTS.terminal[1]);
      return withBase(raw, {
        id, layout: 'code', title: str(raw.title), steps: strings(raw.steps, COUNTS.codeSteps[1]), file: str(raw.file),
        code: list(raw.code).map(str).slice(0, COUNTS.code[1]),
        ...(terminal.length ? { terminal } : {}),
      });
    }
    case 'compare': {
      const side = (value: unknown) => {
        const item = isObject(value) ? value : {};
        return { heading: str(item.heading), points: strings(item.points, COUNTS.points[1]) };
      };
      return withBase(raw, { id, layout: 'compare', title: str(raw.title), left: side(raw.left), right: side(raw.right) });
    }
    case 'timeline':
      return withBase(raw, {
        id, layout: 'timeline', title: str(raw.title),
        steps: list(raw.steps).filter(isObject).map((item) => {
          const src = source(item.src);
          return { label: str(item.label), text: str(item.text), ...(src ? { src } : {}) };
        }).slice(0, COUNTS.timeline[1]),
      });
    case 'closing': {
      const subtitle = optStr(raw.subtitle);
      return withBase(raw, { id, layout: 'closing', title: str(raw.title), ...(subtitle ? { subtitle } : {}), takeaways: strings(raw.takeaways, COUNTS.takeaways[1]) });
    }
    default:
      return null;
  }
}

export function normalizeDeck(raw: unknown): Deck {
  const input = isObject(raw) ? raw : {};
  const language = str(input.language) || 'en';
  const labels = isObject(input.labels) ? input.labels : {};
  const seen = new Set<string>();
  const slides = list(input.slides).map(normalizeSlide).filter((slide): slide is Slide => slide !== null).map((slide) => {
    if (seen.has(slide.id)) slide = { ...slide, id: newSlideId() };
    seen.add(slide.id);
    return slide;
  });
  return {
    v: SCHEMA_VERSION,
    title: str(input.title),
    language,
    dir: input.dir === 'rtl' || input.dir === 'ltr' ? input.dir : directionFor(language),
    theme: isTheme(input.theme) ? input.theme : DEFAULT_THEME,
    source: str(input.source),
    labels: {
      part: str(labels.part) || 'Part',
      vs: str(labels.vs) || 'vs',
      // Absent means the default "Noetix" tag; an empty string means the user removed it.
      ...(typeof labels.brand === 'string' ? { brand: labels.brand.trim().slice(0, 40) } : {}),
      ...(isLogoData(labels.logo) ? { logo: labels.logo } : {}),
      ...(isAccent(labels.accent) ? { accent: labels.accent.toLowerCase() } : {}),
    },
    slides,
  };
}
