import { describe, expect, it } from 'vitest';
import { spendGuestUse } from '../features/auth/guest/guest-limits';
import { isSignInRequired } from '../infrastructure/api/api-errors';
import { applyGuestMutation } from '../features/webpage/guest/guest-page.store';
import { MemoryStorage } from './helpers/memory-storage';

const refusal = (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => error);

describe('guest local allowance', () => {
  it('allows two highlights and one note, then asks to sign in', async () => {
    const storage = new MemoryStorage();
    const save = async () => 'saved';
    await spendGuestUse('highlight', save, storage);
    await spendGuestUse('highlight', save, storage);
    expect(isSignInRequired(await refusal(spendGuestUse('highlight', save, storage)))).toBe(true);
    await spendGuestUse('note', save, storage); // counted separately
    expect(isSignInRequired(await refusal(spendGuestUse('note', save, storage)))).toBe(true);
  });

  it('does not count a save that failed, and never runs a refused one', async () => {
    const storage = new MemoryStorage();
    await refusal(spendGuestUse('note', async () => { throw new Error('disk'); }, storage));
    await spendGuestUse('note', async () => 'saved', storage);
    let ran = false;
    await refusal(spendGuestUse('note', async () => { ran = true; }, storage));
    expect(ran).toBe(false);
  });
});

describe('guest page summary', () => {
  const page = { url: 'https://example.com', title: 'T', highlights: [], notes: [] };

  it('keeps the page summary and one per selected passage', () => {
    const withPage = applyGuestMutation(page, { op: 'putSummary', selectedText: null, text: 'whole' });
    const withPassage = applyGuestMutation(withPage, { op: 'putSummary', selectedText: 'passage', text: 'first' });
    const replaced = applyGuestMutation(withPassage, { op: 'putSummary', selectedText: 'passage', text: 'second' });
    expect(replaced.summary).toBe('whole');
    expect(replaced.selectionSummaries?.map((row) => row.text)).toEqual(['second']);
  });
});
