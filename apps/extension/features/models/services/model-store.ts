import { chromeStorage } from '../../../infrastructure/storage/chrome-storage';
import { subscribeToBalance, subscribeToModelRejected } from '../../../infrastructure/api/credit-events';
import { isRecord } from '../../../shared/utils/guards';
import type { BillingOverview, ModelCatalog } from '../types/models.types';
import { normalizeBillingOverview, normalizeModelCatalog } from '../utils/model-options';
import { fetchBillingOverview, fetchModelCatalog } from './models.service';
import { selectedModelKey, writeSelectedModel } from './model-selection';

/**
 * One shared, cached copy of the user's plan catalog and credit balance for every panel.
 *
 * - The model list only changes with a plan or catalog change, so it is fetched once and kept for
 *   CATALOG_TTL (and across panel reopenings through chrome.storage).
 * - The balance is updated by the balance the backend returns with each AI response, so it is
 *   not polled; it is only re-read from the server when it has not been refreshed for BILLING_TTL.
 * - Concurrent callers share one in-flight request instead of each making their own.
 */

export const CATALOG_TTL = 10 * 60 * 1000;
export const BILLING_TTL = 5 * 60 * 1000;

export interface ModelState {
  catalog: ModelCatalog | null;
  billing: BillingOverview | null;
  catalogAt: number;
  billingAt: number;
  /** The last load failed and nothing usable is cached. */
  failed: boolean;
}

const empty = (): ModelState => ({ catalog: null, billing: null, catalogAt: 0, billingAt: 0, failed: false });

const states = new Map<string, ModelState>();
const listeners = new Map<string, Set<() => void>>();
const inFlight = new Map<string, Promise<void>>();
const restored = new Set<string>();
let activeUserId: string | null = null;

const stateKey = (userId: string) => `noetix.modelState.v1.${encodeURIComponent(userId)}`;

export const getModelState = (userId: string): ModelState => states.get(userId) ?? empty();

function setState(userId: string, patch: Partial<ModelState>, persist = true) {
  const next = { ...getModelState(userId), ...patch };
  states.set(userId, next);
  listeners.get(userId)?.forEach((listener) => listener());
  if (persist && next.catalog) {
    void chromeStorage
      .set({ [stateKey(userId)]: { catalog: next.catalog, billing: next.billing, catalogAt: next.catalogAt, billingAt: next.billingAt } })
      .catch(() => undefined);
  }
}

export function subscribeToModelState(userId: string, listener: () => void): () => void {
  const set = listeners.get(userId) ?? new Set<() => void>();
  set.add(listener);
  listeners.set(userId, set);
  return () => { set.delete(listener); };
}

/** Restores the last snapshot so a reopened panel paints instantly with no request. */
async function restore(userId: string) {
  if (restored.has(userId)) return;
  restored.add(userId);
  try {
    const raw = (await chromeStorage.get<Record<string, unknown>>(stateKey(userId)))[stateKey(userId)];
    if (!isRecord(raw) || typeof raw.catalogAt !== 'number') return;
    const current = getModelState(userId);
    if (current.catalog) return;
    setState(userId, {
      catalog: normalizeModelCatalog(raw.catalog),
      billing: normalizeBillingOverview(raw.billing),
      catalogAt: raw.catalogAt,
      billingAt: typeof raw.billingAt === 'number' ? raw.billingAt : 0,
    }, false);
  } catch {
    // A missing snapshot only costs one request.
  }
}

const isStale = (at: number, ttl: number) => Date.now() - at >= ttl;

/** Loads whatever is missing or stale. Cheap to call often: fresh data makes no request. */
export async function loadModelState(apiBase: string, userId: string, options: { force?: boolean } = {}): Promise<void> {
  activeUserId = userId;
  await restore(userId);
  const needsCatalog = options.force || isStale(getModelState(userId).catalogAt, CATALOG_TTL);
  const needsBilling = options.force || isStale(getModelState(userId).billingAt, BILLING_TTL);
  if (!needsCatalog && !needsBilling) return;

  const existing = inFlight.get(userId);
  if (existing) return existing;

  const run = (async () => {
    const [catalog, billing] = await Promise.all([
      needsCatalog ? fetchModelCatalog(apiBase).catch(() => null) : Promise.resolve(undefined),
      needsBilling ? fetchBillingOverview(apiBase).catch(() => null) : Promise.resolve(undefined),
    ]);
    const patch: Partial<ModelState> = { failed: false };
    if (catalog) { patch.catalog = catalog; patch.catalogAt = Date.now(); }
    if (billing) { patch.billing = billing; patch.billingAt = Date.now(); }
    patch.failed = !getModelState(userId).catalog && !catalog;
    setState(userId, patch);
  })().finally(() => inFlight.delete(userId));
  inFlight.set(userId, run);
  return run;
}

/** Applies a balance returned by the backend with an AI response. No request is made. */
export function applyBalance(userId: string, balance: number): void {
  const { billing } = getModelState(userId);
  if (!billing) return;
  setState(userId, { billing: { ...billing, credits: { ...billing.credits, balance } }, billingAt: Date.now() });
}

export async function clearModelData(userId: string): Promise<void> {
  states.delete(userId);
  restored.delete(userId);
  await chromeStorage.remove([stateKey(userId), selectedModelKey(userId)]).catch(() => undefined);
}

// The API layer reports balances and model refusals; this keeps the store honest without polling.
subscribeToBalance((balance) => { if (activeUserId) applyBalance(activeUserId, balance); });
subscribeToModelRejected(() => {
  if (!activeUserId) return;
  const userId = activeUserId;
  void writeSelectedModel(userId, 'auto').catch(() => undefined);
  setState(userId, { catalogAt: 0 }, false); // the list is out of date: re-read it next time
});
