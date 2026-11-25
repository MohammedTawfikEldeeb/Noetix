import { ApiRequestError, billingErrorCode, isSignInRequired } from '../../../infrastructure/api/api-errors';

export type ErrorAction =
  | { kind: 'plans'; label: string; path: string }
  | { kind: 'signin'; label: string };

/**
 * What a refused request should offer the user. A used-up allowance points at their own
 * billing page, a missing model or feature at the plans page, and a signed-out user who hit
 * the guest limit is asked to sign in. Any other error gets nothing.
 */
export function errorAction(error: unknown, signedIn: boolean): ErrorAction | null {
  const code = billingErrorCode(error);
  if (code === 'plan_limit_reached') {
    return { kind: 'plans', label: 'View your plan usage', path: '/account/billing' };
  }
  if (code) return { kind: 'plans', label: 'See plans', path: '/pricing' };
  if (!signedIn && (isSignInRequired(error) || (error instanceof ApiRequestError && error.status === 429))) {
    return { kind: 'signin', label: 'Sign in' };
  }
  return null;
}
