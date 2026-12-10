/**
 * The slide deck data model, shared by the extension, the website and the backend's
 * `app/schemas/decks.py` (keep the two in step). A deck is data only: the model writes
 * text into fixed layouts, and all of the look comes from the themes in this package.
 */

export const SCHEMA_VERSION = 1;

export const THEMES = ['aurora', 'editorial', 'bold', 'swiss', 'sunset', 'notebook', 'forest', 'ocean', 'terminal', 'royal'] as const;
export type ThemeId = (typeof THEMES)[number];
export const DEFAULT_THEME: ThemeId = 'aurora';

export const THEME_INFO: Record<ThemeId, { name: string; hint: string }> = {
  aurora: { name: 'Aurora', hint: 'Dark · glowing' },
  editorial: { name: 'Editorial', hint: 'Paper · serif' },
  bold: { name: 'Bold', hint: 'Blue · loud' },
  swiss: { name: 'Swiss', hint: 'Minimal · one red' },
  sunset: { name: 'Sunset', hint: 'Warm · gradient' },
  notebook: { name: 'Notebook', hint: 'Handwritten · study' },
  forest: { name: 'Forest', hint: 'Deep green · serif' },
  ocean: { name: 'Ocean', hint: 'Light · fresh blue' },
  terminal: { name: 'Terminal', hint: 'Black · green code' },
  royal: { name: 'Royal', hint: 'Violet · gold' },
};

export const LENGTHS = ['short', 'standard', 'detailed'] as const;
export type DeckLength = (typeof LENGTHS)[number];
export const DEFAULT_LENGTH: DeckLength = 'standard';
/** About how many slides each length asks for. */
export const LENGTH_SLIDES: Record<DeckLength, number> = { short: 6, standard: 10, detailed: 15 };

export const LAYOUTS = ['cover', 'section', 'bullets', 'stat', 'quote', 'cards', 'code', 'compare', 'timeline', 'closing'] as const;
export type LayoutId = (typeof LAYOUTS)[number];

/** Where a slide's content comes from: a second of the video, or (later) a page of a PDF. */
export type SlideSource = { t: number } | { p: number };

export const ICON_NAMES = [
  'terminal', 'refresh', 'code', 'file', 'git', 'folder', 'book', 'lightbulb', 'target', 'rocket',
  'shield', 'zap', 'chart', 'trending', 'users', 'user', 'globe', 'clock', 'calendar', 'check',
  'star', 'heart', 'money', 'cart', 'sliders', 'database', 'cloud', 'lock', 'key', 'search',
  'message', 'mic', 'video', 'image', 'pin', 'flag', 'trophy', 'sparkles', 'flask', 'leaf',
  'layers', 'link', 'cpu', 'wrench', 'alert', 'graduation', 'package', 'activity', 'phone', 'home',
] as const;
export type IconName = (typeof ICON_NAMES)[number];

type Base = { id: string; src?: SlideSource; notes?: string };

export type CoverSlide = Base & { layout: 'cover'; kicker: string; title: string; subtitle: string };
export type SectionSlide = Base & { layout: 'section'; number: string; title: string; subtitle?: string };
export type BulletItem = { text: string; src?: SlideSource };
export type BulletsSlide = Base & { layout: 'bullets'; title: string; bullets: BulletItem[] };
export type StatSlide = Base & { layout: 'stat'; value: string; label: string; context: string };
export type QuoteSlide = Base & { layout: 'quote'; quote: string; speaker?: string };
export type Card = { icon: IconName; heading: string; text: string; src?: SlideSource };
export type CardsSlide = Base & { layout: 'cards'; title: string; cards: Card[] };
export type CodeSlide = Base & { layout: 'code'; title: string; steps: string[]; file: string; code: string[]; terminal?: string[] };
export type CompareSide = { heading: string; points: string[] };
export type CompareSlide = Base & { layout: 'compare'; title: string; left: CompareSide; right: CompareSide };
export type TimelineStep = { label: string; text: string; src?: SlideSource };
export type TimelineSlide = Base & { layout: 'timeline'; title: string; steps: TimelineStep[] };
export type ClosingSlide = Base & { layout: 'closing'; title: string; subtitle?: string; takeaways: string[] };

export type Slide =
  | CoverSlide | SectionSlide | BulletsSlide | StatSlide | QuoteSlide
  | CardsSlide | CodeSlide | CompareSlide | TimelineSlide | ClosingSlide;

/**
 * `brand` is the footer's name tag: absent shows "Noetix" with its logo, "" hides it, other text replaces it.
 * `logo` is the person's own logo (a base64 image data URL), shown on the cover, the closing slide and the
 * footer. `accent` (#rrggbb) replaces the theme's accent color, so the deck carries their identity.
 */
export type DeckLabels = { part: string; vs: string; brand?: string; logo?: string; accent?: string };
export const BRAND_MAX = 40;
/** Longest logo data URL a deck keeps (about 150 KB of image). */
export const LOGO_MAX = 200_000;
const LOGO_PATTERN = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/;
export const isLogoData = (value: unknown): value is string => typeof value === 'string' && value.length <= LOGO_MAX && LOGO_PATTERN.test(value);
export const isAccent = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);

export type Deck = {
  v: number;
  title: string;
  /** The language the deck is written in (an output-language code such as `en` or `ar-EG`). */
  language: string;
  dir: 'ltr' | 'rtl';
  theme: ThemeId;
  /** What the footer credits: the video's title. */
  source: string;
  labels: DeckLabels;
  slides: Slide[];
};

/** How many items each list field takes. */
export const COUNTS = {
  bullets: [2, 5],
  cards: [3, 4],
  codeSteps: [2, 4],
  code: [1, 12],
  terminal: [0, 6],
  points: [2, 4],
  timeline: [3, 5],
  takeaways: [2, 4],
} as const;

/**
 * Display units for each field. A CJK character counts as two, since it is about twice as
 * wide. Generation trims to these; the editor only warns, and the auto-fit shrinks the text.
 */
export const LIMITS = {
  deckTitle: 120,
  kicker: 48,
  title: 70,
  subtitle: 160,
  number: 3,
  bullet: 110,
  value: 12,
  label: 60,
  context: 140,
  quote: 200,
  speaker: 60,
  cardHeading: 32,
  cardText: 120,
  step: 80,
  file: 40,
  codeLine: 60,
  heading: 24,
  point: 70,
  stepLabel: 24,
  stepText: 80,
  takeaway: 110,
  notes: 1000,
} as const;

const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/;

/** The width of `text` in display units. */
export function displayUnits(text: string): number {
  let units = 0;
  for (const char of text) units += WIDE.test(char) ? 2 : 1;
  return units;
}

/** Whether a deck in `language` reads right to left. */
export function directionFor(language: string): 'ltr' | 'rtl' {
  return /^(ar|fa|he|ur)(-|$)/i.test(language) ? 'rtl' : 'ltr';
}

export const isTheme = (value: unknown): value is ThemeId => typeof value === 'string' && (THEMES as readonly string[]).includes(value);
export const isLength = (value: unknown): value is DeckLength => typeof value === 'string' && (LENGTHS as readonly string[]).includes(value);
export const isIcon = (value: unknown): value is IconName => typeof value === 'string' && (ICON_NAMES as readonly string[]).includes(value);

/** The second a slide or item points at, when it points at a video. */
export const secondsOf = (src: SlideSource | undefined): number | null => (src && 't' in src ? src.t : null);

/** `75` → `1:15`, `3725` → `1:02:05`. */
export function formatTimestamp(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

let idCounter = 0;
/** A slide id that is unique within a deck. */
export function newSlideId(): string {
  idCounter += 1;
  return `s${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
