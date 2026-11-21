import { isRecord } from '../../../shared/utils/guards';
import type { BillingOverview, ModelCatalog, ModelInfo } from '../types/models.types';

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
/** Providers the picker lists first, in this order; anything else follows alphabetically. */
const PROVIDER_ORDER = Object.keys(PROVIDER_LABELS);

export const providerLabel = (provider: string): string =>
  PROVIDER_LABELS[provider] ?? provider.charAt(0).toUpperCase() + provider.slice(1);

export function formatContextWindow(tokens: number | null | undefined): string | null {
  if (!tokens || tokens <= 0) return null;
  if (tokens >= 1_000_000) return `${Math.round(tokens / 100_000) / 10}M`.replace('.0M', 'M');
  return `${Math.round(tokens / 1000)}K`;
}

export function formatCredits(credits: number): string {
  if (!Number.isFinite(credits) || credits <= 0) return '0';
  if (credits >= 100) return Math.round(credits).toLocaleString('en-US');
  return String(Math.round(credits * 10) / 10);
}

export type CreditHealth = 'ok' | 'low' | 'empty';

export function creditHealth(balance: number, allowance: number): CreditHealth {
  if (balance <= 0) return 'empty';
  return allowance > 0 && balance / allowance <= 0.15 ? 'low' : 'ok';
}

/** Share of the allowance left, clamped to 0-100 for a progress bar. */
export function creditPercent(balance: number, allowance: number): number {
  if (allowance <= 0) return balance > 0 ? 100 : 0;
  return Math.max(0, Math.min(100, Math.round((balance / allowance) * 100)));
}

export interface ModelOption {
  value: string;
  label: string;
  group?: string;
  /** Second line: what the model is good for. */
  description?: string;
  /** Short facts shown beside it, e.g. provider and context window. */
  meta?: string;
  premium?: boolean;
  locked?: boolean;
  requiredPlan?: string;
}

const modelMeta = (model: ModelInfo) =>
  [providerLabel(model.provider), formatContextWindow(model.context_window)].filter(Boolean).join(' · ');

/** Picker entries: Auto first, then models grouped by provider. Locked models stay visible so users see what upgrading unlocks. */
export function buildModelOptions(catalog: ModelCatalog): ModelOption[] {
  const fallback = catalog.models.find((model) => model.id === catalog.default);
  const auto: ModelOption = {
    value: AUTO_MODEL,
    label: 'Auto',
    description: fallback ? `Recommended for your plan · ${fallback.display_name}` : 'Recommended for your plan',
  };
  const groups = new Map<string, ModelInfo[]>();
  for (const model of catalog.models) groups.set(model.provider, [...(groups.get(model.provider) ?? []), model]);
  const providers = [...groups.keys()].sort((a, b) => {
    const rank = (provider: string) => PROVIDER_ORDER.indexOf(provider) === -1 ? PROVIDER_ORDER.length : PROVIDER_ORDER.indexOf(provider);
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  const options = providers.flatMap((provider) => (groups.get(provider) ?? []).map((model): ModelOption => ({
    value: model.id,
    label: model.display_name,
    group: providerLabel(provider),
    description: model.description ?? undefined,
    meta: modelMeta(model),
    premium: model.is_premium,
    locked: model.locked,
    requiredPlan: model.required_plan?.name,
  })));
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
    is_premium: raw.is_premium === true,
    is_default: raw.is_default === true,
    locked: raw.locked === true,
    required_plan: plan,
    credits_per_typical_request: num(raw.credits_per_typical_request) ?? 0,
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

export function normalizeBillingOverview(raw: unknown): BillingOverview | null {
  if (!isRecord(raw) || !isRecord(raw.plan) || !isRecord(raw.credits)) return null;
  const planId = str(raw.plan.id);
  const balance = num(raw.credits.balance);
  const allowance = num(raw.credits.monthly_allowance);
  if (!planId || balance === null || allowance === null) return null;
  const premium = isRecord(raw.premium) && num(raw.premium.used) !== null && num(raw.premium.cap) !== null
    ? { used: raw.premium.used as number, cap: raw.premium.cap as number }
    : null;
  return {
    plan: { id: planId, name: str(raw.plan.name) ?? planId, price_egp_monthly: num(raw.plan.price_egp_monthly), price_usd_monthly: num(raw.plan.price_usd_monthly) },
    status: str(raw.status) ?? 'active',
    cancel_at_period_end: raw.cancel_at_period_end === true,
    period_end: str(raw.period_end) ?? '',
    credits: { balance, monthly_allowance: allowance },
    premium,
    features: normalizeFeatures(raw.features),
    required_plans: normalizeRequiredPlans(raw.required_plans),
    limits: normalizeLimits(raw.limits),
  };
}

function normalizeFeatures(raw: unknown): Record<string, boolean> {
  return isRecord(raw) ? Object.fromEntries(Object.entries(raw).filter(([, value]) => typeof value === 'boolean')) as Record<string, boolean> : {};
}

function normalizeRequiredPlans(raw: unknown): Record<string, { id: string; name: string } | null> {
  if (!isRecord(raw)) return {};
  const out: Record<string, { id: string; name: string } | null> = {};
  for (const [key, value] of Object.entries(raw)) {
    out[key] = isRecord(value) && str(value.id) && str(value.name) ? { id: value.id as string, name: value.name as string } : null;
  }
  return out;
}

function normalizeLimits(raw: unknown): Record<string, { used: number; limit: number | null }> {
  if (!isRecord(raw)) return {};
  const out: Record<string, { used: number; limit: number | null }> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (isRecord(value) && num(value.used) !== null) out[key] = { used: value.used as number, limit: num(value.limit) };
  }
  return out;
}
