import type { Flashcard, Rating } from '../../../shared/api/api';
import { localeInfo } from '../../../shared/i18n';

/** "<1m", "10m", "4d": when the card comes back for a rating, in the app's language. */
export function comesBack(seconds: number, lang: string = localeInfo().lang): string {
  const unit = (value: number, u: 'minute' | 'hour' | 'day' | 'month') =>
    new Intl.NumberFormat(lang, { style: 'unit', unit: u, unitDisplay: 'narrow', maximumFractionDigits: 0 }).format(value);
  if (seconds < 60) return `<${unit(1, 'minute')}`;
  if (seconds < 3600) return unit(Math.round(seconds / 60), 'minute');
  if (seconds < 86400) return unit(Math.round(seconds / 3600), 'hour');
  if (seconds < 86400 * 30) return unit(Math.round(seconds / 86400), 'day');
  return unit(Math.round(seconds / (86400 * 30)), 'month');
}

export function missedCards(cards: readonly Flashcard[], results: Record<string, Rating>): Flashcard[] {
  return cards.filter((c) => results[c.id] === 'again' || results[c.id] === 'hard');
}
