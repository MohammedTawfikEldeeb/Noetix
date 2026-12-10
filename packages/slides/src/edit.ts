import type { Deck, Slide } from './schema';

/**
 * Editing helpers on plain deck data. A field path names one piece of text in a slide, as the
 * renderer writes it in `data-field`: `title`, `bullets.2.text`, `left.points.0`, `code`…
 * Multi-line fields (`code`, `terminal`) are edited as one text with a line per item.
 */

const MULTILINE = new Set(['code', 'terminal']);

export const isMultilineField = (path: string): boolean => MULTILINE.has(path);

type Container = Record<string, unknown> | unknown[];

function walk(slide: Slide, path: string): { parent: Container; key: string } | null {
  const parts = path.split('.');
  let node: unknown = slide;
  for (const part of parts.slice(0, -1)) {
    if (node === null || typeof node !== 'object') return null;
    node = (node as Record<string, unknown>)[part];
  }
  const key = parts[parts.length - 1];
  if (node === null || typeof node !== 'object' || key === undefined) return null;
  return { parent: node as Container, key };
}

/** The text at `path`, or null when the slide has no such field. */
export function getField(slide: Slide, path: string): string | null {
  const found = walk(slide, path);
  if (!found) return null;
  const value = (found.parent as Record<string, unknown>)[found.key];
  if (Array.isArray(value) && MULTILINE.has(path)) return value.map(String).join('\n');
  return typeof value === 'string' ? value : null;
}

/** A copy of the slide with `path` set to `value`. Unknown paths leave the slide as it is. */
export function setField(slide: Slide, path: string, value: string): Slide {
  const copy = JSON.parse(JSON.stringify(slide)) as Slide;
  const found = walk(copy, path);
  if (!found) return slide;
  const target = found.parent as Record<string, unknown>;
  if (MULTILINE.has(path)) {
    const lines = value.replace(/\r\n?/g, '\n').split('\n');
    while (lines.length && lines[lines.length - 1]!.trim() === '') lines.pop();
    if (path === 'terminal' && !lines.length) delete target[found.key];
    else target[found.key] = lines;
    return copy;
  }
  if (!(found.key in target) && !['subtitle', 'speaker'].includes(path)) return slide;
  target[found.key] = value.replace(/\s*\n\s*/g, ' ');
  return copy;
}

/** Every editable text in a slide, with its path. */
export function textFields(slide: Slide): { path: string; value: string }[] {
  const out: { path: string; value: string }[] = [];
  const add = (path: string, value: string | undefined) => {
    if (typeof value === 'string') out.push({ path, value });
  };
  switch (slide.layout) {
    case 'cover': add('kicker', slide.kicker); add('title', slide.title); add('subtitle', slide.subtitle); break;
    case 'section': add('number', slide.number); add('title', slide.title); add('subtitle', slide.subtitle); break;
    case 'bullets': add('title', slide.title); slide.bullets.forEach((item, i) => add(`bullets.${i}.text`, item.text)); break;
    case 'stat': add('value', slide.value); add('label', slide.label); add('context', slide.context); break;
    case 'quote': add('quote', slide.quote); add('speaker', slide.speaker); break;
    case 'cards':
      add('title', slide.title);
      slide.cards.forEach((card, i) => { add(`cards.${i}.heading`, card.heading); add(`cards.${i}.text`, card.text); });
      break;
    case 'code':
      add('title', slide.title);
      slide.steps.forEach((step, i) => add(`steps.${i}`, step));
      add('file', slide.file);
      slide.code.forEach((line, i) => add(`code.${i}`, line));
      slide.terminal?.forEach((line, i) => add(`terminal.${i}`, line));
      break;
    case 'compare':
      add('title', slide.title);
      for (const side of ['left', 'right'] as const) {
        add(`${side}.heading`, slide[side].heading);
        slide[side].points.forEach((point, i) => add(`${side}.points.${i}`, point));
      }
      break;
    case 'timeline':
      add('title', slide.title);
      slide.steps.forEach((step, i) => { add(`steps.${i}.label`, step.label); add(`steps.${i}.text`, step.text); });
      break;
    case 'closing': add('title', slide.title); add('subtitle', slide.subtitle); slide.takeaways.forEach((item, i) => add(`takeaways.${i}`, item)); break;
  }
  if (slide.notes) add('notes', slide.notes);
  return out;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export type FindOptions = { matchCase?: boolean; wholeWord?: boolean };

function pattern(query: string, options: FindOptions): RegExp {
  const body = escapeRegExp(query);
  // A "word" boundary that also works for Arabic and other non-Latin letters (and their marks).
  const word = '[\\p{L}\\p{M}\\p{N}_]';
  const wrapped = options.wholeWord ? `(?<!${word})${body}(?!${word})` : body;
  return new RegExp(wrapped, options.matchCase ? 'gu' : 'giu');
}

/** How many times `query` appears in the deck's text, and on which slides. */
export function findInDeck(deck: Deck, query: string, options: FindOptions = {}): { count: number; slides: number[] } {
  if (!query) return { count: 0, slides: [] };
  const regex = pattern(query, options);
  let count = 0;
  const slides: number[] = [];
  deck.slides.forEach((slide, index) => {
    let here = 0;
    for (const { value } of textFields(slide)) here += (value.match(regex) ?? []).length;
    if (here) slides.push(index);
    count += here;
  });
  if (deck.title.match(regex)) count += (deck.title.match(regex) ?? []).length;
  return { count, slides };
}

/** The deck with every `query` replaced, in the title too. One step for undo. */
export function replaceInDeck(deck: Deck, query: string, replacement: string, options: FindOptions = {}): Deck {
  if (!query) return deck;
  const regex = pattern(query, options);
  const swap = (value: string) => value.replace(regex, () => replacement);
  const replaceIn = (node: unknown, key: string): unknown => {
    if (typeof node === 'string') return ['id', 'layout', 'icon'].includes(key) ? node : swap(node);
    if (Array.isArray(node)) return node.map((item) => replaceIn(item, key));
    if (node && typeof node === 'object') {
      return Object.fromEntries(Object.entries(node).map(([childKey, value]) => [childKey, childKey === 'src' ? value : replaceIn(value, childKey)]));
    }
    return node;
  };
  return { ...deck, title: swap(deck.title), slides: deck.slides.map((slide) => replaceIn(slide, '') as Slide) };
}
