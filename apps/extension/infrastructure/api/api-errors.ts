import { isModelRejection, publishModelRejected } from './usage-events';

/** What a used-up allowance refusal says about itself; each field only when the backend sent it. */
export interface RefusedQuota {
  limit: number;
  period?: string;
  label?: string;
  planName?: string;
  /** The plan the user is on now. */
  currentPlan?: { id: string; name: string };
  resetsAt?: string;
  /** Some allowance is left, just not enough for this request (premium credits). */
  shortfall?: boolean;
}

export function readRefusedQuota(source: Record<string, unknown> | undefined): RefusedQuota | undefined {
  if (typeof source?.limit !== 'number') return undefined;
  const text = (value: unknown) => typeof value === 'string' ? value : undefined;
  return {
    limit: source.limit, period: text(source.period), label: text(source.limit_label), planName: text(source.required_plan_name),
    currentPlan: typeof source.plan_id === 'string' && typeof source.plan_name === 'string' ? { id: source.plan_id, name: source.plan_name } : undefined,
    resetsAt: text(source.resets_at),
    ...(typeof source.amount === 'number' && source.amount > 1 && typeof source.used === 'number' && source.used < source.limit
      ? { shortfall: true } : {}),
  };
}

/** Error raised for a non-success backend response, carrying the HTTP status and, when sent, the stable error code. */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    /** For `model_not_in_plan`: the plan id that includes the model. */
    readonly requiredPlan?: string,
    /** For `plan_limit_reached`: the allowance that ran out. */
    readonly quota?: RefusedQuota,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/** Refusals that mean "this needs a different plan" rather than "something broke". */
const BILLING_STATUS = {
  model_not_in_plan: 403,
  plan_limit_reached: 402,
  feature_not_in_plan: 403,
} as const;

export type BillingErrorCode = keyof typeof BILLING_STATUS;

export const billingStatusForCode = (code: unknown): number | undefined =>
  typeof code === 'string' && code in BILLING_STATUS ? BILLING_STATUS[code as BillingErrorCode] : undefined;

/** The API's refusal once a guest has used their one free try: only signing in helps. */
export const isSignInRequired = (error: unknown): boolean =>
  error instanceof ApiRequestError && error.code === 'sign_in_required';

/** The billing code of an error, or null for any other failure. */
export function billingErrorCode(error: unknown): BillingErrorCode | null {
  const code = error instanceof ApiRequestError ? error.code : undefined;
  return billingStatusForCode(code) ? code as BillingErrorCode : null;
}

type ApiErrorBody = { detail?: unknown; error?: { message?: unknown; code?: unknown; required_plan?: unknown } };

/** Extracts the backend's error message (`detail` or `error.message`) from a response. */
export async function readApiError(response: Response, fallback: string): Promise<ApiRequestError> {
  const body = await response.json().catch(() => null) as ApiErrorBody | null;
  const detail = typeof body?.detail === 'string' ? body.detail : undefined;
  const message = typeof body?.error?.message === 'string' ? body.error.message : undefined;
  const code = typeof body?.error?.code === 'string' ? body.error.code : undefined;
  const requiredPlan = typeof body?.error?.required_plan === 'string' ? body.error.required_plan : undefined;
  if (isModelRejection(code)) publishModelRejected();
  return new ApiRequestError(detail || message || `${fallback} (${response.status}).`, response.status, code, requiredPlan, readRefusedQuota(body?.error));
}

/** Parses a JSON body, throwing the backend error for non-2xx responses. */
export async function readJson<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) throw await readApiError(response, fallback);
  return await response.json() as T;
}

/** Asserts a success status for endpoints without a body (e.g. 204 deletes). */
export async function ensureOk(response: Response, fallback: string): Promise<void> {
  if (!response.ok) throw await readApiError(response, fallback);
}
