/** One entry of GET /models. `locked` is display-only; the backend re-checks the plan on every AI request. */
export interface ModelInfo {
  id: string;
  display_name: string;
  provider: string;
  description: string | null;
  context_window: number | null;
  capabilities: string[];
  /** basic / advanced / deep. Above basic, the model decides which allowance a request spends. */
  tier: string;
  /** "fast" starts answering right away, "thinking" reasons first; null when the backend has not timed it. */
  speed: 'fast' | 'thinking' | null;
  is_premium: boolean;
  is_default: boolean;
  locked: boolean;
  required_plan: { id: string; name: string } | null;
  /** The allowance a request on this model draws on, or null when the action's own quota applies. */
  quota_key: string | null;
  /** Premium credits one use costs; 0 for basic models, which count as one action. */
  credits: number;
}

export interface ModelCatalog {
  plan: { id: string; name: string };
  default: string | null;
  /** The saved choice if it is still usable on this plan, otherwise null (meaning "auto"). */
  selected: string | null;
  models: ModelInfo[];
}

/** One metered feature: what the plan allows and how much of it is left this period. */
export interface Quota {
  key: string;
  label: string;
  noun: string;
  /** The cap as the backend words it: "800 / month", "3 / day", "Unlimited", "Not included". */
  text: string;
  limit: number | null;
  period: string;
  used: number;
  remaining: number | null;
  unlimited: boolean;
  included: boolean;
  resets_at: string | null;
  /** When this one is used up, the cheapest plan that still has room. */
  required_plan: { id: string; name: string } | null;
}

export interface PlanFeature {
  key: string;
  label: string;
  included: boolean;
  required_plan: { id: string; name: string } | null;
}

/** GET /billing/entitlements: the user's plan and everything they may still do this period. */
export interface Entitlements {
  plan: { id: string; name: string };
  quotas: Quota[];
  features: PlanFeature[];
}
