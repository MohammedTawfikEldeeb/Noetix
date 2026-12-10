import { SCHEMA_VERSION, directionFor, type Deck } from './schema';

/**
 * A one-slide deck for the style picker: a cover made from the video's own title and channel,
 * so the six previews cost nothing and need no AI. The part after a colon (or the last word)
 * is the highlighted part, the way a generated title marks it.
 */
export function previewDeck(input: { title: string; channel?: string; language?: string }): Deck {
  const raw = input.title.replace(/\*/g, '').replace(/\s+/g, ' ').trim() || 'Your video';
  const title = raw.length > 64 ? `${raw.slice(0, 61).trimEnd()}…` : raw;
  const colon = title.search(/[:|–—-]\s/);
  let marked: string;
  if (colon > 0 && colon < title.length - 3) {
    marked = `${title.slice(0, colon + 1)} *${title.slice(colon + 1).replace(/^[\s|–—-]+/, '').trim()}*`;
  } else {
    const words = title.split(' ');
    marked = words.length > 1 ? `${words.slice(0, -1).join(' ')} *${words[words.length - 1]}*` : `*${title}*`;
  }
  const language = input.language || 'en';
  const channel = input.channel?.trim();
  return {
    v: SCHEMA_VERSION,
    title,
    language,
    dir: directionFor(language),
    theme: 'aurora',
    source: channel || title,
    labels: { part: 'Part', vs: 'vs' },
    slides: [{ id: 'preview', layout: 'cover', kicker: channel ? `${channel} · YouTube` : 'YouTube', title: marked, subtitle: '' }],
  };
}
