import { describe, expect, it } from 'vitest';
import {
  ACTION_CREDITS,
  FIXED_MODEL_ACTIONS,
  blocksFor,
  computeActionCost,
  itemChars,
  type Credits,
} from '../features/credits/services/credits.store';
import { ApiError } from '../shared/api/api';

const sampleCredits = (balance: number): Credits => ({
  balance,
  plan: { limit: 300, used: 300 - balance, remaining: balance, resets_at: null },
  extra: 0,
  welcome: null,
  actions: { ...ACTION_CREDITS },
  packs: [],
});

describe('credits cost rules', () => {
  it('matches web app base action costs', () => {
    expect(ACTION_CREDITS).toEqual({
      summary: 1,
      chat: 1,
      note_draft: 1,
      quiz: 2,
      flashcards: 2,
      slides: 3,
      ocr_page: 1,
    });
  });

  it('computes 30k-token blocks (about 120k chars per block)', () => {
    expect(blocksFor(undefined)).toBe(1);
    expect(blocksFor(0)).toBe(1);
    expect(blocksFor(40_000)).toBe(1);
    expect(blocksFor(120_000)).toBe(1);
    expect(blocksFor(120_004)).toBe(2);
    expect(blocksFor(300_000)).toBe(3);
  });

  it('applies model multiplier to flexible actions and keeps fixed actions at 1x', () => {
    const credits = sampleCredits(10);
    expect(computeActionCost('summary', { multiplier: 3, sourceChars: 120_000, credits })).toEqual({
      cost: 3,
      approx: false,
      enough: true,
      balance: 10,
    });
    expect(computeActionCost('chat', { multiplier: 2, sourceChars: 240_004, credits })).toEqual({
      cost: 6,
      approx: true,
      enough: true,
      balance: 10,
    });

    for (const fixed of ['quiz', 'flashcards', 'slides'] as const) {
      expect(FIXED_MODEL_ACTIONS.has(fixed)).toBe(true);
      const res = computeActionCost(fixed, { multiplier: 5, sourceChars: 10_000, credits });
      expect(res.cost).toBe(ACTION_CREDITS[fixed]);
    }
  });

  it('flags insufficient balance accurately', () => {
    const low = sampleCredits(2);
    expect(computeActionCost('slides', { credits: low })).toEqual({
      cost: 3,
      approx: false,
      enough: false,
      balance: 2,
    });
  });

  it('estimates source characters from transcript, PDF page count, or webpage text', () => {
    expect(itemChars(null)).toBeUndefined();
    expect(itemChars({ transcript: { segments: [{ text: 'hello' }, { text: 'world' }] } })).toBe(12);
    expect(itemChars({ page_count: 12 })).toBe(30_000);
    expect(itemChars({ extracted_text: 'abcdef' })).toBe(6);
  });

  it('marks not_enough_credits and plan refusals as billing ApiErrors', () => {
    const err = new ApiError('Out of credits', 402, 'not_enough_credits', undefined, { amount: 3, balance: 1 });
    expect(err.isBilling).toBe(true);
    expect(err.credits).toEqual({ amount: 3, balance: 1 });
    expect(new ApiError('Server error', 500, 'internal').isBilling).toBe(false);
  });
});
