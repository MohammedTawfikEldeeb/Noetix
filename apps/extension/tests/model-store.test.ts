import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishCreditsFrom, publishModelRejected } from '../infrastructure/api/credit-events';
import { readApiError } from '../infrastructure/api/api-errors';
import { readSseStream } from '../infrastructure/api/sse';
import type { BillingOverview, ModelCatalog } from '../features/models/types/models.types';

vi.mock('../features/models/services/models.service', () => ({
  fetchModelCatalog: vi.fn(),
  fetchBillingOverview: vi.fn(),
}));

import { fetchBillingOverview, fetchModelCatalog } from '../features/models/services/models.service';
import { BILLING_TTL, CATALOG_TTL, clearModelData, getModelState, loadModelState } from '../features/models/services/model-store';
import { parseSelectedModel } from '../features/models/services/model-selection';

const catalog: ModelCatalog = {
  plan: { id: 'free', name: 'Free' }, default: 'a', selected: null,
  models: [{ id: 'a', display_name: 'A', provider: 'openai', description: null, context_window: 131000, capabilities: [], is_premium: false, is_default: true, locked: false, required_plan: null, credits_per_typical_request: 1 }],
};
const billing = (balance: number): BillingOverview => ({
  plan: { id: 'free', name: 'Free', price_egp_monthly: null, price_usd_monthly: null }, status: 'active', cancel_at_period_end: false, period_end: '2026-12-01T00:00:00Z',
  credits: { balance, monthly_allowance: 20 }, premium: null, features: {}, required_plans: {}, limits: {},
});

const catalogFetch = vi.mocked(fetchModelCatalog);
const billingFetch = vi.mocked(fetchBillingOverview);
let user = 0;
let now = 1_000_000;

beforeEach(() => {
  user += 1;
  now = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  catalogFetch.mockReset().mockResolvedValue(catalog);
  billingFetch.mockReset().mockResolvedValue(billing(20));
});
afterEach(() => vi.restoreAllMocks());

const id = () => `user-${user}`;

describe('shared model and credit state', () => {
  it('fetches the catalog and the balance once, then serves every panel from the cache', async () => {
    await loadModelState('api', id());
    await loadModelState('api', id());
    await loadModelState('api', id());
    expect(catalogFetch).toHaveBeenCalledTimes(1);
    expect(billingFetch).toHaveBeenCalledTimes(1);
    expect(getModelState(id()).catalog?.models).toHaveLength(1);
  });

  it('lets simultaneous callers share one request instead of each making their own', async () => {
    await Promise.all([loadModelState('api', id()), loadModelState('api', id()), loadModelState('api', id())]);
    expect(catalogFetch).toHaveBeenCalledTimes(1);
    expect(billingFetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the model list far longer than the balance, and refreshes only what is stale', async () => {
    await loadModelState('api', id());
    now += BILLING_TTL + 1;
    await loadModelState('api', id());
    expect(billingFetch).toHaveBeenCalledTimes(2);
    expect(catalogFetch).toHaveBeenCalledTimes(1); // the list is not stale yet
    now += CATALOG_TTL;
    await loadModelState('api', id());
    expect(catalogFetch).toHaveBeenCalledTimes(2);
  });

  it('can be forced to refresh', async () => {
    await loadModelState('api', id());
    await loadModelState('api', id(), { force: true });
    expect(catalogFetch).toHaveBeenCalledTimes(2);
    expect(billingFetch).toHaveBeenCalledTimes(2);
  });

  it('updates the balance from the one returned with an AI response, with no request', async () => {
    await loadModelState('api', id());
    publishCreditsFrom({ type: 'done', credits: { balance: 17.25 } });
    expect(getModelState(id()).billing?.credits.balance).toBe(17.25);
    expect(billingFetch).toHaveBeenCalledTimes(1);
  });

  it('ignores responses that carry no balance, or a malformed one', async () => {
    await loadModelState('api', id());
    publishCreditsFrom({ type: 'done' });
    publishCreditsFrom({ credits: { balance: 'lots' } });
    publishCreditsFrom(null);
    expect(getModelState(id()).billing?.credits.balance).toBe(20);
  });

  it('reads a balance straight out of an SSE stream', async () => {
    await loadModelState('api', id());
    const frames = [{ type: 'delta', text: 'hi' }, { type: 'done', credits: { balance: 3.5 } }];
    await readSseStream(new Response(frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('')), () => undefined);
    expect(getModelState(id()).billing?.credits.balance).toBe(3.5);
  });

  it('marks a failed first load without losing the chance to retry', async () => {
    catalogFetch.mockRejectedValue(new Error('down'));
    billingFetch.mockRejectedValue(new Error('down'));
    await loadModelState('api', id());
    expect(getModelState(id())).toMatchObject({ catalog: null, failed: true });
    catalogFetch.mockResolvedValue(catalog);
    await loadModelState('api', id(), { force: true });
    expect(getModelState(id())).toMatchObject({ failed: false });
    expect(getModelState(id()).catalog).not.toBeNull();
  });

  it('keeps a cached catalog when a later refresh fails', async () => {
    await loadModelState('api', id());
    catalogFetch.mockRejectedValue(new Error('down'));
    await loadModelState('api', id(), { force: true });
    expect(getModelState(id()).catalog).not.toBeNull();
    expect(getModelState(id()).failed).toBe(false);
  });

  it('re-reads the model list after the backend refuses the chosen model', async () => {
    await loadModelState('api', id());
    publishModelRejected();
    await loadModelState('api', id());
    expect(catalogFetch).toHaveBeenCalledTimes(2);
  });

  it('turns a not-in-plan refusal over HTTP into a refreshed list too', async () => {
    await loadModelState('api', id());
    const response = new Response(JSON.stringify({ error: { code: 'model_not_in_plan', message: 'Not in your plan.' } }), { status: 403 });
    await readApiError(response, 'Failed');
    await loadModelState('api', id());
    expect(catalogFetch).toHaveBeenCalledTimes(2);
  });

  it('forgets everything on sign-out', async () => {
    await loadModelState('api', id());
    await clearModelData(id());
    expect(getModelState(id()).catalog).toBeNull();
  });
});

describe('the locally chosen model', () => {
  it('accepts model ids and falls back to auto for anything else', () => {
    expect(parseSelectedModel('claude-sonnet-5.5')).toBe('claude-sonnet-5.5');
    expect(parseSelectedModel('qwen/qwen3.8-flash')).toBe('qwen/qwen3.8-flash');
    expect(parseSelectedModel('SovereignEG/Qwen3.8-27B-FP8')).toBe('SovereignEG/Qwen3.8-27B-FP8');
    for (const bad of [undefined, null, 42, '', '<script>', 'x'.repeat(80), 'has space']) expect(parseSelectedModel(bad)).toBe('auto');
  });
});
