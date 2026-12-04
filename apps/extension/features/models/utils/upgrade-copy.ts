import type { RefusedQuota } from '../../../infrastructure/api/api-errors';

export interface UpgradeCopy {
  title: string;
  detail: string;
  /** The first one is the primary button. */
  actions: Array<{ label: string; path: string }>;
  note?: string;
}

const resetDate = (iso: string | undefined): string | null => {
  const date = iso ? new Date(iso) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : null;
};

/**
 * What the plan popup says and offers. Renewing (buying the current plan again, which starts a new
 * billing period) is offered only where it frees the allowance: on a paid plan, for a weekly or
 * monthly limit. Daily limits follow the calendar day and totals never reset.
 * `quota` is absent for a model or feature the plan does not include; `message` is the backend's.
 */
export function upgradeCopy(quota: RefusedQuota | undefined, message: string): UpgradeCopy {
  if (!quota) return { title: 'Upgrade your plan', detail: message, actions: [{ label: 'See plans', path: '/pricing' }] };

  const { limit, period, planName, currentPlan } = quota;
  const noun = quota.label ?? 'uses';
  // The Pro trial is free and cannot be bought again, so it is never renewed.
  const trial = currentPlan?.id === 'trial';
  const paid = Boolean(currentPlan && currentPlan.id !== 'free' && !trial);
  const renew = paid && limit > 0 && (period === 'week' || period === 'month') ? currentPlan : undefined;
  // A paid user checks out from their billing page; everyone else starts at the plans.
  const upgradePath = paid || trial ? '/account/billing' : '/pricing';

  const actions: UpgradeCopy['actions'] = [];
  if (planName) actions.push({ label: `Upgrade to ${planName}`, path: upgradePath });
  if (renew) actions.push({ label: `Renew ${renew.name}`, path: `/account/billing?plan=${encodeURIComponent(renew.id)}` });
  if (!actions.length) actions.push({ label: 'See plans', path: upgradePath });

  if (limit <= 0) return { title: 'This isn’t in your plan', detail: message, actions };

  const count = limit.toLocaleString('en-US');
  const resets = resetDate(quota.resetsAt);
  const wait = resets ? ` Your limit resets on ${resets}.` : '';
  const offer = renew && planName ? `Renew ${renew.name} to start again, or upgrade to ${planName} for more.`
    : renew ? `Renew ${renew.name} to start again.${wait}`
    : planName ? `Upgrade to ${planName} for more.${wait}`
    : wait.trim() || 'Compare plans to see your options.';

  if (trial) {
    // Its window is the trial itself: when it ends the account is on Free, not reset.
    const used = quota.shortfall ? message : `You’ve used all ${count} ${noun} in your Pro trial.`;
    const next = planName ? ` Upgrade to ${planName} to keep going.` : ' Compare plans to keep going.';
    const still = quota.key === 'premium_credits' ? ' The standard models still work until your trial ends.' : '';
    return { title: quota.shortfall ? 'Not enough credits for this' : 'You’ve used your trial allowance', detail: `${used}${next}${still}`, actions };
  }

  const note = renew ? 'Renewing starts a new billing period today. Unused days don’t carry over.' : undefined;
  // The backend's message says what the request needs and what is left, so keep its words.
  if (quota.shortfall) return { title: 'Not enough credits for this', detail: `${message}${wait}`, actions, note };

  return {
    title: 'You’ve reached your limit',
    detail: `${period === 'total' ? `Your plan holds ${count} ${noun}.` : `You’ve used all ${count} ${noun}.`} ${offer}`,
    actions,
    note,
  };
}
