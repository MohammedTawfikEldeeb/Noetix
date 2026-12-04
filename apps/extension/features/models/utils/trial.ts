/** The 7-day Pro trial a new account starts on, as GET /billing/me reports it. */
export interface TrialInfo {
  /** Whole days left, a part day counting as one. */
  daysLeft: number;
  endsAt: Date;
}

/** Reads the untrusted `trial` field of GET /billing/me; null when no trial runs. */
export function readTrial(body: unknown): TrialInfo | null {
  const trial = (body as { trial?: { days_left?: unknown; ends_at?: unknown } | null } | null)?.trial;
  const daysLeft = trial?.days_left;
  const endsAt = typeof trial?.ends_at === 'string' ? new Date(trial.ends_at) : null;
  if (typeof daysLeft !== 'number' || !Number.isFinite(daysLeft) || daysLeft <= 0) return null;
  if (!endsAt || Number.isNaN(endsAt.getTime())) return null;
  return { daysLeft: Math.ceil(daysLeft), endsAt };
}

/** chrome.storage.local key that remembers the welcome was shown, once per account. */
export const trialWelcomeKey = (userId: string) => `noetix.trialWelcomeSeen.${userId}`;

export const daysText = (days: number) => `${days} ${days === 1 ? 'day' : 'days'}`;
