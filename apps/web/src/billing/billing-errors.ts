export interface RefusedQuota {
  limit: number;
  used?: number;
  period?: string;
  label?: string;
  planName?: string;
  currentPlan?: { id: string; name: string };
  resetsAt?: string;
  /** Some allowance is left, just not enough for this request (premium credits). */
  shortfall?: boolean;
}

export class WebApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly requiredPlan?: string,
    readonly requiredPlanName?: string,
    readonly feature?: string,
    readonly quota?: RefusedQuota,
  ) {
    super(message);
    this.name = 'WebApiError';
  }
}

const BILLING_CODES = new Set(['plan_limit_reached', 'feature_not_in_plan', 'model_not_in_plan']);

export function isBillingError(error: unknown): error is WebApiError {
  return error instanceof WebApiError && typeof error.code === 'string' && BILLING_CODES.has(error.code);
}

function readQuota(source: Record<string, unknown> | undefined): RefusedQuota | undefined {
  if (typeof source?.limit !== 'number') return undefined;
  const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined);
  return {
    limit: source.limit,
    used: typeof source.used === 'number' ? source.used : undefined,
    period: str(source.period),
    label: str(source.limit_label),
    planName: str(source.required_plan_name),
    currentPlan:
      typeof source.plan_id === 'string' && typeof source.plan_name === 'string'
        ? { id: source.plan_id, name: source.plan_name }
        : undefined,
    resetsAt: str(source.resets_at),
    shortfall:
      typeof source.amount === 'number' && source.amount > 1 && typeof source.used === 'number' && source.used < source.limit,
  };
}

function buildFromPayload(
  status: number,
  body: { detail?: unknown; error?: Record<string, unknown> } | null,
  fallback: string,
): WebApiError {
  const err = body?.error;
  const detail = typeof body?.detail === 'string' && body.detail.trim() ? body.detail : undefined;
  const message = typeof err?.message === 'string' && err.message.trim() ? err.message : undefined;
  const code = typeof err?.code === 'string' ? err.code : undefined;
  const requiredPlan = typeof err?.required_plan === 'string' ? err.required_plan : undefined;
  const requiredPlanName = typeof err?.required_plan_name === 'string' ? err.required_plan_name : undefined;
  const feature = typeof err?.feature === 'string' ? err.feature : undefined;
  return new WebApiError(
    detail || message || fallback,
    status,
    code,
    requiredPlan,
    requiredPlanName,
    feature,
    readQuota(err),
  );
}

export async function parseWebApiError(response: Response, fallback: string): Promise<WebApiError> {
  const body = (await response.json().catch(() => null)) as { detail?: unknown; error?: Record<string, unknown> } | null;
  const suffix = response.statusText ? `${fallback} (${response.status})` : fallback;
  return buildFromPayload(response.status, body, suffix);
}

export function parseStreamError(event: Record<string, unknown>, fallback: string): WebApiError {
  return buildFromPayload(402, { error: event }, fallback);
}

const PERIOD_TEXT: Record<string, string> = {
  day: 'a day',
  week: 'every 7 days',
  month: 'a month',
};

function formatResetDate(iso: string | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export interface UpgradeCopy {
  title: string;
  detail: string;
  usage?: {
    label: string;
    used: number;
    limit: number;
    periodText: string;
  };
  resetText?: string;
  actions: Array<{ label: string; href: string; primary?: boolean }>;
  note?: string;
}

export function buildUpgradeCopy(error: WebApiError): UpgradeCopy {
  const quota = error.quota;
  const planTarget = error.requiredPlan ? `/account/billing?plan=${encodeURIComponent(error.requiredPlan)}` : '/pricing';
  const targetName = error.requiredPlanName || quota?.planName || (error.requiredPlan ? error.requiredPlan[0]!.toUpperCase() + error.requiredPlan.slice(1) : undefined);

  if (error.code !== 'plan_limit_reached' || !quota) {
    const actions: UpgradeCopy['actions'] = [];
    if (targetName) {
      actions.push({ label: `Upgrade to ${targetName}`, href: planTarget, primary: true });
    } else {
      actions.push({ label: 'See plans', href: '/pricing', primary: true });
    }
    return {
      title: targetName ? `Upgrade to ${targetName}` : 'Not included in your plan',
      detail: error.message,
      actions,
    };
  }

  const { limit, used, period, currentPlan } = quota;
  const noun = quota.label ?? 'uses';
  const paid = Boolean(currentPlan && currentPlan.id !== 'free');
  const renew = paid && limit > 0 && (period === 'week' || period === 'month') ? currentPlan : undefined;
  const upgradeHref = paid ? planTarget : error.requiredPlan ? `/pricing?plan=${encodeURIComponent(error.requiredPlan)}` : '/pricing';

  const actions: UpgradeCopy['actions'] = [];
  if (targetName) {
    actions.push({ label: `Upgrade to ${targetName}`, href: upgradeHref, primary: true });
  }
  if (renew) {
    actions.push({
      label: `Renew ${renew.name}`,
      href: `/account/billing?plan=${encodeURIComponent(renew.id)}`,
      primary: !targetName,
    });
  }
  if (!actions.length) {
    actions.push({ label: 'See plans', href: upgradeHref, primary: true });
  }

  if (limit <= 0) {
    return {
      title: 'This isn’t in your plan',
      detail: error.message,
      actions,
    };
  }

  const count = limit.toLocaleString('en-US');
  const reset = formatResetDate(quota.resetsAt);
  const resetText = reset ? `Resets on ${reset}` : undefined;
  const wait = reset ? ` Your limit resets on ${reset}.` : '';
  const offer = renew && targetName
    ? `Renew ${renew.name} to start again, or upgrade to ${targetName} for more.`
    : renew
    ? `Renew ${renew.name} to start again.${wait}`
    : targetName
    ? `Upgrade to ${targetName} for more.${wait}`
    : wait.trim() || 'Compare plans to see your options.';

  return {
    title: quota.shortfall ? 'Not enough credits for this' : 'You’ve reached your limit',
    // On a shortfall the backend's message says what the request needs and what is left.
    detail: quota.shortfall
      ? `${error.message}${wait}`
      : `${period === 'total' ? `Your plan holds ${count} ${noun}.` : `You’ve used all ${count} ${noun}.`} ${offer}`,
    usage: {
      label: noun,
      used: Math.min(limit, used ?? limit),
      limit,
      periodText: PERIOD_TEXT[period ?? ''] || (period === 'total' ? 'total' : 'a month'),
    },
    resetText,
    actions,
    note: renew ? 'Renewing starts a new billing period today. Unused days don’t carry over.' : undefined,
  };
}
