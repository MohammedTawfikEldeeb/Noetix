import { describe, expect, it } from 'vitest';
import { comesBack, missedCards } from '../features/flashcards/utils/flashcards.utils';
import { readCard, readSet } from '../shared/api/api';

describe('flashcards', () => {
  it('formats spaced-repetition intervals in English and other locales', () => {
    expect(comesBack(30, 'en')).toBe('<1m');
    expect(comesBack(600, 'en')).toBe('10m');
    expect(comesBack(7_200, 'en')).toBe('2h');
    expect(comesBack(345_600, 'en')).toBe('4d');
    expect(comesBack(86_400 * 60, 'en')).toBe('2m');
    expect(comesBack(345_600, 'ar').length).toBeGreaterThan(0);
  });

  it('filters missed cards (again / hard) and normalizes set payloads', () => {
    const rawSet = readSet({
      id: 'set-1',
      content_id: 'c1',
      title: 'Key Terms',
      dir: 'ltr',
      card_count: 3,
      due_count: 2,
      new_count: 1,
      cards: [
        { id: '1', deck_id: 'set-1', position: 0, front: 'Q1', back: 'A1', next: { again: 60, hard: 300, good: 86400, easy: 345600 } },
        { id: '2', deck_id: 'set-1', position: 1, front: 'Q2', back: 'A2', next: { again: 60, hard: 300, good: 86400, easy: 345600 } },
        { id: '3', deck_id: 'set-1', position: 2, front: 'Q3', back: 'A3', next: { again: 60, hard: 300, good: 86400, easy: 345600 } },
      ],
      source_title: 'Doc',
      updated_at: '2026-01-01',
    });
    expect(rawSet.cards).toHaveLength(3);
    expect(missedCards(rawSet.cards, { '1': 'again', '2': 'good', '3': 'hard' }).map((c) => c.id)).toEqual(['1', '3']);
    expect(readCard({ id: 'x', next: { again: 45 } }).next.again).toBe(45);
  });
});
