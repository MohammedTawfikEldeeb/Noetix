/** What the one-time welcome says about a new account's Pro trial, and whether to say it. */

export interface TrialWelcomeInfo {
  daysLeft: number;
  endsAt: Date;
  /** What the whole trial includes; each is null when the API did not say. */
  credits: number | null;
  summaries: number | null;
  chats: number | null;
  noteDrafts: number | null;
  transcripts: number | null;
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
    const limit = (key: string): number | null => {
      const value = entitlements?.quotas?.find((quota) => quota.key === key)?.limit;
      return typeof value === 'number' && value > 0 ? value : null;
    };
    return {
      daysLeft: Math.ceil(daysLeft),
      endsAt,
      credits: limit('premium_credits'),
      summaries: limit('basic_summaries'),
      chats: limit('chat_messages'),
      noteDrafts: limit('note_drafts'),
      transcripts: limit('transcripts'),
    };
  } catch {
    return null;
  }
}

export function markTrialWelcomeSeen(userId: string, store: Store = window.localStorage): void {
  try { store.setItem(trialWelcomeKey(userId), new Date().toISOString()); } catch { /* Storage disabled: it may show again. */ }
}
