import { isRecord } from '../../../shared/utils/guards';
import type { Entitlements, ModelCatalog, ModelInfo, PlanFeature, Quota } from '../types/models.types';

/** Value of the picker entry that means "use my plan's default model". */
export const AUTO_MODEL = 'auto';

const PROVIDER_LABELS: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  qwen: 'Qwen',
  meta: 'Meta',
  mistral: 'Mistral',
  glm: 'GLM',
};
/** Cheapest first: the order locked sections are listed in. Unknown plans follow. */
const PLAN_ORDER = ['free', 'starter', 'pro', 'ultimate'];

export const providerLabel = (provider: string): string =>
  PROVIDER_LABELS[provider] ?? provider.charAt(0).toUpperCase() + provider.slice(1);

export function formatContextWindow(tokens: number | null | undefined): string | null {
  if (!tokens || tokens <= 0) return null;
  if (tokens >= 1_000_000) return `${Math.round(tokens / 100_000) / 10}M`.replace('.0M', 'M');
  return `${Math.round(tokens / 1000)}K`;
}

const count = (value: number) => Math.max(0, Math.round(value)).toLocaleString('en-US');

export type QuotaHealth = 'ok' | 'low' | 'empty';

/** How close one allowance is to running out. Unlimited is always fine. `cost` is what the next
 *  use takes: an allowance too small for it is as good as empty. */
export function quotaHealth(quota: Quota, cost = 1): QuotaHealth {
  if (quota.unlimited) return 'ok';
  if (!quota.included || (quota.remaining ?? 0) < Math.max(1, cost)) return 'empty';
  const limit = quota.limit ?? 0;
  return limit > 0 && (quota.remaining ?? 0) / limit <= 0.15 ? 'low' : 'ok';
}

/** Share of the allowance used, clamped to 0-100 for a progress bar. */
export function quotaPercent(quota: Quota): number {
  const limit = quota.limit ?? 0;
  if (quota.unlimited || limit <= 0) return quota.unlimited ? 0 : 100;
  return Math.max(0, Math.min(100, Math.round((quota.used / limit) * 100)));
}

/** "7 of 20 left" / "Unlimited" / "Not included", for a meter row. */
export function quotaValueText(quota: Quota): string {
  if (!quota.included) return 'Not included';
  if (quota.unlimited) return 'Unlimited';
  return `${count(quota.remaining ?? 0)} of ${count(quota.limit ?? 0)} left`;
}

/** The short form for the model chip: "7 left", "Unlimited", "None left". */
export function quotaShortText(quota: Quota | undefined): string | null {
  if (!quota?.included) return quota ? 'Not included' : null;
  if (quota.unlimited) return 'Unlimited';
  const remaining = quota.remaining ?? 0;
  const unit = quota.key === 'premium_credits' ? ' credits' : '';
  return remaining > 0 ? `${count(remaining)}${unit} left` : 'None left';
}

export function resetLabel(quota: Quota): string | null {
  if (!quota.resets_at) return null;
  const date = new Date(quota.resets_at);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** The allowance a request on this model would spend: its tier's, or the action's own. */
export function quotaForModel(entitlements: Entitlements | null, model: ModelInfo | undefined, fallback = 'basic_summaries'): Quota | undefined {
  if (!entitlements) return undefined;
  const key = model?.quota_key ?? fallback;
  return entitlements.quotas.find((quota) => quota.key === key);
}

export interface ModelOption {
  value: string;
  label: string;
  group?: string;
  /** Provider display name, for filtering. */
  provider?: string;
  /** Second line: what the model is good for. */
  description?: string;
  /** Short facts shown beside it, e.g. provider and context window. */
  meta?: string;
  premium?: boolean;
  speed?: 'fast' | 'thinking';
  locked?: boolean;
  requiredPlan?: string;
}

const creditsText = (credits: number) => credits > 0 ? `${count(credits)} ${credits === 1 ? 'credit' : 'credits'}` : null;

const modelMeta = (model: ModelInfo) =>
  [providerLabel(model.provider), formatContextWindow(model.context_window), creditsText(model.credits)].filter(Boolean).join(' · ');

/**
 * Picker entries: Auto first, then every model the plan includes, then locked models under the
 * cheapest plan that unlocks them. Locked models stay visible so users see what upgrading unlocks.
 * Within a section the backend's order is kept.
 */
export function buildModelOptions(catalog: ModelCatalog): ModelOption[] {
  const fallback = catalog.models.find((model) => model.id === catalog.default);
  const auto: ModelOption = {
    value: AUTO_MODEL,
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
    meta: modelMeta(model),
    premium: model.is_premium,
    speed: model.speed ?? undefined,
    locked: model.locked,
    requiredPlan: model.required_plan?.name,
  }));
  return [auto, ...options];
}

/** The picker value for a saved preference, falling back to Auto when the model is gone or no longer included. */
export function selectedOptionValue(catalog: ModelCatalog, preference: string): string {
  const model = catalog.models.find((entry) => entry.id === preference);
  return model && !model.locked ? model.id : AUTO_MODEL;
}

const str = (value: unknown): string | null => typeof value === 'string' && value ? value : null;
const num = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;

function normalizeModel(raw: unknown): ModelInfo | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id);
  const displayName = str(raw.display_name);
  const provider = str(raw.provider);
  if (!id || !displayName || !provider) return null;
  const plan = isRecord(raw.required_plan) && str(raw.required_plan.id) && str(raw.required_plan.name)
    ? { id: raw.required_plan.id as string, name: raw.required_plan.name as string }
    : null;
  return {
    id,
    display_name: displayName,
    provider,
    description: str(raw.description),
    context_window: num(raw.context_window),
    capabilities: Array.isArray(raw.capabilities) ? raw.capabilities.filter((item): item is string => typeof item === 'string') : [],
    tier: str(raw.tier) ?? 'basic',
    speed: raw.speed === 'fast' || raw.speed === 'thinking' ? raw.speed : null,
    is_premium: raw.is_premium === true,
    is_default: raw.is_default === true,
    locked: raw.locked === true,
    required_plan: plan,
    quota_key: str(raw.quota_key),
    credits: num(raw.credits) ?? 0,
  };
}

/** Coerces the untrusted GET /models body; malformed entries are dropped rather than breaking the picker. */
export function normalizeModelCatalog(raw: unknown): ModelCatalog {
  const body = isRecord(raw) ? raw : {};
  const plan = isRecord(body.plan) ? body.plan : {};
  return {
    plan: { id: str(plan.id) ?? 'free', name: str(plan.name) ?? 'Free' },
    default: str(body.default),
    selected: str(body.selected),
    models: Array.isArray(body.models) ? body.models.map(normalizeModel).filter((model): model is ModelInfo => model !== null) : [],
  };
}

const planRef = (raw: unknown): { id: string; name: string } | null =>
  isRecord(raw) && str(raw.id) && str(raw.name) ? { id: raw.id as string, name: raw.name as string } : null;

function normalizeQuota(raw: unknown): Quota | null {
  if (!isRecord(raw)) return null;
  const key = str(raw.key);
  const used = num(raw.used);
  if (!key || used === null) return null;
  const limit = num(raw.limit);
  return {
    key,
    label: str(raw.label) ?? key,
    noun: str(raw.noun) ?? key,
    text: str(raw.text) ?? '',
    limit,
    period: str(raw.period) ?? 'month',
    used,
    remaining: num(raw.remaining),
    unlimited: raw.unlimited === true,
    included: raw.included !== false,
    resets_at: str(raw.resets_at),
    required_plan: planRef(raw.required_plan),
  };
}

function normalizeFeature(raw: unknown): PlanFeature | null {
  if (!isRecord(raw)) return null;
  const key = str(raw.key);
  if (!key) return null;
  return {
    key,
    label: str(raw.label) ?? key,
    included: raw.included === true,
    required_plan: planRef(raw.required_plan),
  };
}

/** Coerces the untrusted GET /billing/entitlements body; a malformed row is dropped rather
 *  than breaking the meter. */
export function normalizeEntitlements(raw: unknown): Entitlements | null {
  if (!isRecord(raw) || !isRecord(raw.plan)) return null;
  const planId = str(raw.plan.id);
  if (!planId) return null;
  const quotas = Array.isArray(raw.quotas)
    ? raw.quotas.map(normalizeQuota).filter((quota): quota is Quota => quota !== null)
    : [];
  const features = Array.isArray(raw.features)
    ? raw.features.map(normalizeFeature).filter((feature): feature is PlanFeature => feature !== null)
    : [];
  return { plan: { id: planId, name: str(raw.plan.name) ?? planId }, quotas, features };
}
