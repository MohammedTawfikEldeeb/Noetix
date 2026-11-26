import { describe, expect, it } from 'vitest';
import { upgradeCopy } from '../features/models/utils/upgrade-copy';

const free = { id: 'free', name: 'Free' };
const pro = { id: 'pro', name: 'Pro' };
const labels = (copy: ReturnType<typeof upgradeCopy>) => copy.actions.map((action) => action.label);

describe('upgradeCopy', () => {
  it('offers only an upgrade on the free plan', () => {
    const copy = upgradeCopy({ limit: 5, period: 'week', label: 'summaries', planName: 'Starter', currentPlan: free }, '');
    expect(copy.actions).toEqual([{ label: 'Upgrade to Starter', path: '/pricing' }]);
    expect(copy.note).toBeUndefined();
  });

  it('offers upgrade or renewal on a paid plan', () => {
    const copy = upgradeCopy({ limit: 300, period: 'month', label: 'summaries', planName: 'Ultimate', currentPlan: pro }, '');
    expect(labels(copy)).toEqual(['Upgrade to Ultimate', 'Renew Pro']);
    expect(copy.actions[1]?.path).toBe('/account/billing?plan=pro');
  });

  it('offers renewal alone when no plan has more room', () => {
    expect(labels(upgradeCopy({ limit: 300, period: 'month', currentPlan: pro }, ''))).toEqual(['Renew Pro']);
  });

  it('never offers renewal for a limit it cannot reset', () => {
    for (const period of ['total', 'day']) {
      expect(labels(upgradeCopy({ limit: 20, period, planName: 'Ultimate', currentPlan: pro }, ''))).toEqual(['Upgrade to Ultimate']);
    }
    expect(labels(upgradeCopy({ limit: 0, period: 'month', planName: 'Ultimate', currentPlan: pro }, 'Not included.'))).toEqual(['Upgrade to Ultimate']);
  });

  it('points at the plans for a model or feature outside the plan', () => {
    expect(upgradeCopy(undefined, 'Not included.')).toMatchObject({ detail: 'Not included.', actions: [{ path: '/pricing' }] });
  });
});
