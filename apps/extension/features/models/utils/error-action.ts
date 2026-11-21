import { ApiRequestError, billingErrorCode } from '../../../infrastructure/api/api-errors';

export type ErrorAction =
  | { kind: 'plans'; label: string; path: string }
  | { kind: 'signin'; label: string };

/**
 * What a refused request should offer the user. Credit and plan refusals point at the web app;
 * a signed-out user who hit the guest limit is asked to sign in. Any other error gets nothing.
 */
export function errorAction(error: unknown, signedIn: boolean): ErrorAction | null {
  const code = billingErrorCode(error);
  if (code === 'insufficient_credits' || code === 'premium_cap_reached') {
    return { kind: 'plans', label: 'View plans & credits', path: '/account/billing' };
  }
  if (code) return { kind: 'plans', label: 'See plans', path: '/pricing' };
  if (!signedIn && error instanceof ApiRequestError && error.status === 429) return { kind: 'signin', label: 'Sign in' };
  return null;
}
