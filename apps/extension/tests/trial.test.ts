import { describe, expect, it } from 'vitest';
import { daysText, readTrial, trialWelcomeKey } from '../features/models/utils/trial';

describe('readTrial', () => {
  it('reads a running trial from GET /billing/me', () => {
    const trial = readTrial({ plan: { id: 'trial' }, trial: { days_left: 7, ends_at: '2026-12-11T10:00:00+00:00' } });
    expect(trial?.daysLeft).toBe(7);
    expect(trial?.endsAt.toISOString()).toBe('2026-12-11T10:00:00.000Z');
  });

  it('is null when no trial runs or the body is malformed', () => {
    for (const body of [null, {}, { trial: null }, { trial: { days_left: 0, ends_at: '2026-12-11T10:00:00Z' } },
      { trial: { days_left: '3', ends_at: '2026-12-11T10:00:00Z' } }, { trial: { days_left: 3, ends_at: 'soon' } }]) {
      expect(readTrial(body)).toBeNull();
    }
  });

  it('remembers the welcome per account and words the days', () => {
    expect(trialWelcomeKey('a')).not.toBe(trialWelcomeKey('b'));
    expect(daysText(1)).toBe('1 day');
    expect(daysText(7)).toBe('7 days');
  });
});
