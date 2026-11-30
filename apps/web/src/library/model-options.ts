/**
 * What the library's model picker lists, grouped and worded like the extension's
 * (apps/extension/features/models/utils/model-options.ts). Kept here on purpose: the website
 * is built from apps/web alone, and importing extension source needs the extension's
 * generated tsconfig, which the build server does not have.
 */

export interface ModelInfo {
  id: string;
  display_name: string;
  provider: string;
  description: string | null;
  context_window: number | null;
  speed: 'fast' | 'thinking' | null;
  /** Locked is display only; the API re-checks the plan on every AI request. */
  locked: boolean;
  required_plan: { id: string; name: string } | null;
  /** The allowance a request on this model draws on, or null when the action's own applies. */
  quota_key: string | null;
  /** Premium credits one use costs; 0 for basic models, which count as one action. */
  credits: number;
}

export interface ModelCatalog {
  plan: { id: string; name: string };
  default: string | null;
  models: ModelInfo[];
}

export interface Quota {
  key: string;
  used: number;
  limit: number | null;
  remaining: number | null;
  unlimited: boolean;
  included: boolean;
}

export interface ModelOption {
  value: string;
  label: string;
  group?: string;
  provider?: string;
  description?: string;
  meta?: string;
  speed?: 'fast' | 'thinking';
  locked?: boolean;
  requiredPlan?: string;
}

const PROVIDER_LABELS: Record<string, string> = {
  openai: 'OpenAI', anthropic: 'Anthropic', google: 'Google', qwen: 'Qwen', meta: 'Meta', mistral: 'Mistral', glm: 'GLM',
};
/** Cheapest first: the order locked sections are listed in. Unknown plans follow. */
const PLAN_ORDER = ['free', 'starter', 'pro', 'ultimate'];

const providerLabel = (provider: string) => PROVIDER_LABELS[provider] ?? provider.charAt(0).toUpperCase() + provider.slice(1);
const count = (value: number) => Math.max(0, Math.round(value)).toLocaleString('en-US');

function contextText(tokens: number | null): string | null {
  if (!tokens || tokens <= 0) return null;
  if (tokens >= 1_000_000) return `${Math.round(tokens / 100_000) / 10}M`;
  return `${Math.round(tokens / 1000)}K`;
}

const creditsText = (credits: number) => (credits > 0 ? `${count(credits)} ${credits === 1 ? 'credit' : 'credits'}` : null);

/** Auto first, then the models in the plan, then locked ones under the cheapest plan that has them. */
export function buildModelOptions(catalog: ModelCatalog): ModelOption[] {
  const fallback = catalog.models.find((model) => model.id === catalog.default);
  const auto: ModelOption = {
    value: 'auto',
    label: 'Auto',
    description: fallback ? `Recommended for your plan · ${fallback.display_name}` : 'Recommended for your plan',
  };
  const rank = (model: ModelInfo) => {
    if (!model.locked) return -1;
    const index = PLAN_ORDER.indexOf(model.required_plan?.id ?? '');
    return index === -1 ? PLAN_ORDER.length : index;
  };
  const options = [...catalog.models].sort((a, b) => rank(a) - rank(b)).map((model): ModelOption => ({
    value: model.id,
    label: model.display_name,
    group: !model.locked ? `Included in ${catalog.plan.name}`
      : model.required_plan ? `${model.required_plan.name} plan` : 'Not in your plan',
    provider: providerLabel(model.provider),
    description: model.description ?? undefined,
    meta: [providerLabel(model.provider), contextText(model.context_window), creditsText(model.credits)].filter(Boolean).join(' · '),
    speed: model.speed ?? undefined,
    locked: model.locked,
    requiredPlan: model.required_plan?.name,
  }));
  return [auto, ...options];
}

/** A saved choice falls back to Auto when the model is gone or no longer included. */
export function selectedOptionValue(catalog: ModelCatalog, choice: string): string {
  const model = catalog.models.find((entry) => entry.id === choice);
  return model && !model.locked ? model.id : 'auto';
}

/** The allowance a request on this model would spend: its own, or the action's. */
export function quotaForModel(quotas: Quota[], model: ModelInfo | undefined, actionKey: string): Quota | undefined {
  const key = model?.quota_key ?? actionKey;
  return quotas.find((quota) => quota.key === key);
}

/** `cost` is what the next use takes: an allowance too small for it counts as empty. */
export function quotaHealth(quota: Quota, cost = 1): 'ok' | 'low' | 'empty' {
  if (quota.unlimited) return 'ok';
  if (!quota.included || (quota.remaining ?? 0) < Math.max(1, cost)) return 'empty';
  const limit = quota.limit ?? 0;
  return limit > 0 && (quota.remaining ?? 0) / limit <= 0.15 ? 'low' : 'ok';
}

export function quotaShortText(quota: Quota | undefined): string | null {
  if (!quota?.included) return quota ? 'Not included' : null;
  if (quota.unlimited) return 'Unlimited';
  const remaining = quota.remaining ?? 0;
  const unit = quota.key === 'premium_credits' ? ' credits' : '';
  return remaining > 0 ? `${count(remaining)}${unit} left` : 'None left';
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown) => (typeof value === 'string' && value ? value : null);
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

function normalizeModel(raw: unknown): ModelInfo | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id);
  const displayName = str(raw.display_name);
  const provider = str(raw.provider);
  if (!id || !displayName || !provider) return null;
  const plan = isRecord(raw.required_plan) ? raw.required_plan : {};
  const planId = str(plan.id);
  const planName = str(plan.name);
  return {
    id,
    display_name: displayName,
    provider,
    description: str(raw.description),
    context_window: num(raw.context_window),
    speed: raw.speed === 'fast' || raw.speed === 'thinking' ? raw.speed : null,
    locked: raw.locked === true,
    required_plan: planId && planName ? { id: planId, name: planName } : null,
    quota_key: str(raw.quota_key),
    credits: num(raw.credits) ?? 0,
  };
}

/** Checks the GET /models body; a malformed entry is dropped rather than breaking the picker. */
export function normalizeModelCatalog(raw: unknown): ModelCatalog {
  const body = isRecord(raw) ? raw : {};
  const plan = isRecord(body.plan) ? body.plan : {};
  return {
    plan: { id: str(plan.id) ?? 'free', name: str(plan.name) ?? 'Free' },
    default: str(body.default),
    models: Array.isArray(body.models) ? body.models.map(normalizeModel).filter((model): model is ModelInfo => model !== null) : [],
  };
}

/** The quota rows of GET /billing/entitlements; anything unreadable is left out. */
export function normalizeQuotas(raw: unknown): Quota[] {
  const rows = isRecord(raw) && Array.isArray(raw.quotas) ? raw.quotas : [];
  return rows.flatMap((row): Quota[] => {
    if (!isRecord(row)) return [];
    const key = str(row.key);
    const used = num(row.used);
    if (!key || used === null) return [];
    return [{ key, used, limit: num(row.limit), remaining: num(row.remaining), unlimited: row.unlimited === true, included: row.included !== false }];
  });
}
