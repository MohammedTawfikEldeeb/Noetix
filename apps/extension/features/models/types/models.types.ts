/** One entry of GET /models. `locked` is display-only; the backend re-checks the plan on every AI request. */
export interface ModelInfo {
  id: string;
  display_name: string;
  provider: string;
  description: string | null;
  context_window: number | null;
  capabilities: string[];
  is_premium: boolean;
  is_default: boolean;
  locked: boolean;
  required_plan: { id: string; name: string } | null;
  /** Credits one long-video summary costs on this model, so models can be compared. */
  credits_per_typical_request: number;
}

export interface ModelCatalog {
  plan: { id: string; name: string };
  default: string | null;
  /** The saved choice if it is still usable on this plan, otherwise null (meaning "auto"). */
  selected: string | null;
  models: ModelInfo[];
}

/** GET /billing/me. Credit amounts are whole credits with up to two decimals. */
export interface BillingOverview {
  plan: { id: string; name: string; price_egp_monthly: number | null; price_usd_monthly: number | null };
  status: string;
  cancel_at_period_end: boolean;
  period_end: string;
  credits: { balance: number; monthly_allowance: number };
  premium: { used: number; cap: number } | null;
  /** Capabilities the plan includes, e.g. `export_notion`. A missing key means not included. */
  features: Record<string, boolean>;
  /** For each feature the plan lacks, the cheapest plan that has it. */
  required_plans: Record<string, { id: string; name: string } | null>;
  limits: Record<string, { used: number; limit: number | null }>;
}
