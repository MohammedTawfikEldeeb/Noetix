import { BRAND_URL, CHECK, DASH, LOGO, PAGE, PLAY, QUOTE_MARK, iconSvg } from './icons';
import { displayUnits, formatTimestamp, type Deck, type Slide, type SlideSource, type ThemeId } from './schema';
import { esc, highlightCode, rich, terminalLine, text } from './text';

/**
 * Deck → HTML. Every layout is drawn on a fixed 1280×720 canvas and scaled to fit wherever it
 * is shown (a thumbnail, the editor, full screen, a PDF page), so it looks the same everywhere.
 * Text elements carry `data-field` (a path into the slide) so the editor can edit them in place.
 */

export const CANVAS = { width: 1280, height: 720 } as const;

export type RenderOptions = {
  /** Run the entrance animation (present mode). */
  animate?: boolean;
  /** Where a timestamp or page chip links to; without it chips are plain labels. */
  linkFor?: (src: SlideSource) => string | null;
};

type Ctx = { rtl: boolean; deck: Deck; linkFor?: RenderOptions['linkFor'] };

const pad = (n: number) => String(n).padStart(2, '0');
const field = (path: string) => `data-field="${esc(path)}"`;
const rv = (i: number) => `rv" style="--i:${i}`;

function chip(src: SlideSource | undefined, ctx: Ctx, small = false): string {
  if (!src) return '';
  const label = 't' in src ? `${PLAY}${formatTimestamp(src.t)}` : `${PAGE}${src.p}`;
  const className = `nx-at${small ? ' sm' : ''}`;
  const href = ctx.linkFor?.(src);
  return href
    ? `<a class="${className}" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`
    : `<span class="${className}">${label}</span>`;
}

const t = (value: string, ctx: Ctx) => text(value, ctx.rtl);
const r = (value: string, ctx: Ctx) => rich(value, ctx.rtl);

function cover(s: Extract<Slide, { layout: 'cover' }>, ctx: Ctx): string {
  return `<div class="nx-orb"></div>
    ${s.kicker ? `<div class="${rv(0)}"><span class="nx-kicker"><i></i><span ${field('kicker')}>${t(s.kicker, ctx)}</span></span></div>` : ''}
    <h1 class="nx-title ${rv(1)}" ${field('title')}>${r(s.title, ctx)}</h1>
    ${s.subtitle ? `<p class="nx-sub ${rv(2)}" ${field('subtitle')}>${t(s.subtitle, ctx)}</p>` : ''}`;
}

function section(s: Extract<Slide, { layout: 'section' }>, ctx: Ctx): string {
  return `<div class="nx-ghost">${esc(s.number)}</div>
    <div class="nx-label ${rv(0)}">${t(ctx.deck.labels.part, ctx)} <span ${field('number')}>${esc(s.number)}</span></div>
    <h1 class="nx-title ${rv(1)}" ${field('title')}>${r(s.title, ctx)}</h1>
    ${s.subtitle ? `<p class="nx-sub ${rv(2)}" ${field('subtitle')}>${t(s.subtitle, ctx)}</p>` : ''}`;
}

function bullets(s: Extract<Slide, { layout: 'bullets' }>, ctx: Ctx): string {
  return `<h2 class="nx-title ${rv(0)}" ${field('title')}>${r(s.title, ctx)}</h2>
    <ul class="nx-bullets" data-n="${s.bullets.length}">${s.bullets.map((item, i) =>
      `<li class="${rv(i + 1)}"><span class="nx-mark"></span><span class="nx-btext"><span ${field(`bullets.${i}.text`)}>${r(item.text, ctx)}</span>${chip(item.src, ctx, true)}</span></li>`).join('')}</ul>`;
}

function stat(s: Extract<Slide, { layout: 'stat' }>, ctx: Ctx): string {
  const units = displayUnits(s.value);
  const length = units <= 4 ? 's' : units <= 7 ? 'm' : 'l';
  return `<div class="nx-statwrap" data-len="${length}">
      <div class="nx-value ${rv(0)}" ${field('value')}>${t(s.value, ctx)}</div>
      <div class="nx-statbody">
        <h2 class="nx-statlabel ${rv(1)}" ${field('label')}>${r(s.label, ctx)}</h2>
        <p class="nx-sub ${rv(2)}" ${field('context')}>${t(s.context, ctx)}</p>
      </div>
    </div>`;
}

function quote(s: Extract<Slide, { layout: 'quote' }>, ctx: Ctx): string {
  return `${QUOTE_MARK}<blockquote class="nx-quote ${rv(0)}" ${field('quote')}>${t(s.quote, ctx)}</blockquote>
    ${s.speaker ? `<div class="nx-speaker ${rv(1)}"><span ${field('speaker')}>${t(s.speaker, ctx)}</span></div>` : ''}`;
}

function cards(s: Extract<Slide, { layout: 'cards' }>, ctx: Ctx): string {
  return `<h2 class="nx-title ${rv(0)}" ${field('title')}>${r(s.title, ctx)}</h2>
    <div class="nx-cards" data-n="${s.cards.length}">${s.cards.map((card, i) => `<article class="nx-card ${rv(i + 1)}">
      <span class="nx-icon">${iconSvg(card.icon)}</span><h3 ${field(`cards.${i}.heading`)}>${t(card.heading, ctx)}</h3>
      <p ${field(`cards.${i}.text`)}>${t(card.text, ctx)}</p>${chip(card.src, ctx, true)}</article>`).join('')}</div>`;
}

function code(s: Extract<Slide, { layout: 'code' }>, ctx: Ctx): string {
  const terminal = s.terminal?.length ? `<pre class="term" ${field('terminal')}>${s.terminal.map(terminalLine).join('\n')}</pre>` : '';
  return `<h2 class="nx-title ${rv(0)}" ${field('title')}>${r(s.title, ctx)}</h2>
    <div class="nx-codegrid"><ol class="nx-steps">${s.steps.map((step, i) => `<li class="${rv(i + 1)}"><span ${field(`steps.${i}`)}>${t(step, ctx)}</span></li>`).join('')}</ol>
    <div class="nx-win ${rv(2)}"><header><i></i><i></i><i></i><span ${field('file')}>${esc(s.file)}</span></header>
      <pre ${field('code')}>${s.code.map(highlightCode).join('\n')}</pre>${terminal}</div></div>`;
}

function compare(s: Extract<Slide, { layout: 'compare' }>, ctx: Ctx): string {
  const side = (key: 'left' | 'right', mark: string, index: number) => {
    const data = s[key];
    return `<section class="nx-col ${key === 'left' ? 'a' : 'b'} ${rv(index)}"><h3 ${field(`${key}.heading`)}>${t(data.heading, ctx)}</h3>
      <ul>${data.points.map((point, i) => `<li>${mark}<span ${field(`${key}.points.${i}`)}>${t(point, ctx)}</span></li>`).join('')}</ul></section>`;
  };
  return `<h2 class="nx-title ${rv(0)}" ${field('title')}>${r(s.title, ctx)}</h2>
    <div class="nx-compare">${side('left', DASH, 1)}<div class="nx-vs">${t(ctx.deck.labels.vs, ctx)}</div>${side('right', CHECK, 2)}</div>`;
}

function timeline(s: Extract<Slide, { layout: 'timeline' }>, ctx: Ctx): string {
  return `<h2 class="nx-title ${rv(0)}" ${field('title')}>${r(s.title, ctx)}</h2>
    <div class="nx-track" style="--n:${Math.max(1, s.steps.length)}">${s.steps.map((step, i) => `<div class="nx-node ${rv(i + 1)}">
      <span class="nx-dot">${i + 1}</span><span class="nx-cmd" ${field(`steps.${i}.label`)}>${t(step.label, ctx)}</span>
      <p ${field(`steps.${i}.text`)}>${t(step.text, ctx)}</p>${chip(step.src, ctx, true)}</div>`).join('')}</div>`;
}

function closing(s: Extract<Slide, { layout: 'closing' }>, ctx: Ctx): string {
  return `<div><h1 class="nx-title ${rv(0)}" ${field('title')}>${r(s.title, ctx)}</h1>
      ${s.subtitle ? `<span class="nx-pill ${rv(1)}"><span ${field('subtitle')}>${t(s.subtitle, ctx)}</span></span>` : ''}</div>
    <ol class="nx-take">${s.takeaways.map((item, i) => `<li class="${rv(i + 2)}"><span ${field(`takeaways.${i}`)}>${t(item, ctx)}</span></li>`).join('')}</ol>`;
}

function body(slide: Slide, ctx: Ctx): string {
  switch (slide.layout) {
    case 'cover': return cover(slide, ctx);
    case 'section': return section(slide, ctx);
    case 'bullets': return bullets(slide, ctx);
    case 'stat': return stat(slide, ctx);
    case 'quote': return quote(slide, ctx);
    case 'cards': return cards(slide, ctx);
    case 'code': return code(slide, ctx);
    case 'compare': return compare(slide, ctx);
    case 'timeline': return timeline(slide, ctx);
    case 'closing': return closing(slide, ctx);
  }
}

/** The footer's name tag: Noetix by default, the deck's own text when set, nothing when emptied. */
function brandHtml(deck: Deck, ctx: Ctx): string {
  const brand = deck.labels.brand;
  const logo = deck.labels.logo;
  if (logo) return `<span class="brand"><img class="nx-brand-logo" src="${esc(logo)}" alt="">${brand?.trim() ? t(brand, ctx) : ''}</span>`;
  // The default tag is a link to Noetix: it stays clickable in the web, the PDF and the PowerPoint.
  if (brand === undefined) return `<a class="brand" href="${BRAND_URL}" target="_blank" rel="noopener noreferrer">${LOGO}Noetix</a>`;
  return brand.trim() ? `<span class="brand">${t(brand, ctx)}</span>` : '';
}

/** Layouts that show timestamps on their items rather than one in the footer. */
const ITEM_CHIPS = new Set<Slide['layout']>(['cards', 'timeline', 'bullets']);

/** One slide: a `section.nx-slide`, to be placed inside `deckHtml`'s `.nx-deck`. */
export function slideHtml(deck: Deck, index: number, options: RenderOptions = {}): string {
  const slide = deck.slides[index];
  if (!slide) return '';
  const total = deck.slides.length;
  const ctx: Ctx = { rtl: deck.dir === 'rtl', deck, linkFor: options.linkFor };
  const progress = (index + 1) / Math.max(1, total);
  return `<section class="nx-slide l-${slide.layout}${options.animate ? ' anim' : ''}" data-slide="${esc(slide.id)}" style="--p:${(progress * 100).toFixed(3)}%;--pp:${progress.toFixed(4)}">
    <div class="nx-bg"></div><div class="nx-progress"></div>
    ${body(slide, ctx)}
    ${deck.labels.logo && (slide.layout === 'cover' || slide.layout === 'closing') ? `<div class="nx-logo"><img src="${esc(deck.labels.logo)}" alt=""></div>` : ''}
    <footer class="nx-foot">${brandHtml(deck, ctx)}<span class="src">${t(deck.source, ctx)}</span>${ITEM_CHIPS.has(slide.layout) ? '' : chip(slide.src, ctx)}<span class="num">${pad(index + 1)} / ${pad(total)}</span></footer>
  </section>`;
}

/** The `.nx-deck` root that carries the theme, direction and language. */
export function deckOpen(deck: Deck, theme: ThemeId = deck.theme, style = ''): string {
  // The person's brand color takes the place of the theme's accent.
  if (deck.labels.accent && /^#[0-9a-fA-F]{6}$/.test(deck.labels.accent)) style = `--accent:${deck.labels.accent};${style}`;
  return `<div class="nx-deck t-${theme}" dir="${deck.dir}" lang="${esc(deck.language)}"${style ? ` style="${style}"` : ''}>`;
}

/**
 * A slide scaled to `width` CSS pixels, ready to drop into a page. The wrapper keeps the
 * 16:9 box; the canvas inside is 1280×720 scaled down.
 */
export function frameHtml(deck: Deck, index: number, width: number, options: RenderOptions & { theme?: ThemeId } = {}): string {
  const scale = width / CANVAS.width;
  return `<div class="nx-frame" style="width:${width}px;height:${Math.round(CANVAS.height * scale)}px">`
    + `${deckOpen(deck, options.theme ?? deck.theme, `transform:scale(${scale})`)}${slideHtml(deck, index, options)}</div></div>`;
}
