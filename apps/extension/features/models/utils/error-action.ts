import { billingErrorCode } from '../../../infrastructure/api/api-errors';

export type ErrorAction = { kind: 'plans'; label: string; path: string };

/**
 * What a refused request should offer the user. A used-up allowance points at their own
 * billing page, a missing model or feature at the plans page. Any other error gets nothing.
 */
export function errorAction(error: unknown): ErrorAction | null {
  const code = billingErrorCode(error);
  if (code === 'plan_limit_reached') {
    return { kind: 'plans', label: 'View your plan usage', path: '/account/billing' };
  }
  if (code) return { kind: 'plans', label: 'See plans', path: '/pricing' };
  return null;
}
