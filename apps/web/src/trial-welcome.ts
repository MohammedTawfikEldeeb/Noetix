/** What the one-time welcome says about a new account's Pro trial, and whether to say it. */

export interface TrialWelcomeInfo {
  daysLeft: number;
  endsAt: Date;
  /** Premium credits the trial includes; null when the API did not say. */
  credits: number | null;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;
type Request = (url: string, init: RequestInit) => Promise<Response>;

export const trialWelcomeKey = (userId: string) => `noetix.trialWelcomeSeen.${userId}`;

/** Null when this browser already showed it, no trial runs, or anything fails. */
export async function loadTrialWelcome(
  token: string,
  userId: string,
  apiBase: string,
  store: Store = window.localStorage,
  request: Request = (url, init) => fetch(url, init),
): Promise<TrialWelcomeInfo | null> {
  try {
    if (store.getItem(trialWelcomeKey(userId))) return null;
    const get = async (path: string): Promise<unknown> => {
      const response = await request(`${apiBase}${path}`, { headers: { Authorization: `Bearer ${token}` } });
      return response.ok ? response.json() : null;
    };
    const trial = (await get('/billing/me') as { trial?: { days_left?: unknown; ends_at?: unknown } | null } | null)?.trial;
    const daysLeft = trial?.days_left;
    const endsAt = new Date(typeof trial?.ends_at === 'string' ? trial.ends_at : Number.NaN);
    if (typeof daysLeft !== 'number' || !(daysLeft > 0) || Number.isNaN(endsAt.getTime())) return null;
    const entitlements = await get('/billing/entitlements').catch(() => null) as { quotas?: Array<{ key?: string; limit?: unknown }> } | null;
    const limit = entitlements?.quotas?.find((quota) => quota.key === 'premium_credits')?.limit;
    return { daysLeft: Math.ceil(daysLeft), endsAt, credits: typeof limit === 'number' && limit > 0 ? limit : null };
  } catch {
    return null;
  }
}

export function markTrialWelcomeSeen(userId: string, store: Store = window.localStorage): void {
  try { store.setItem(trialWelcomeKey(userId), new Date().toISOString()); } catch { /* Storage disabled: it may show again. */ }
}
