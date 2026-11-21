import { describe, expect, it } from 'vitest';
import { ApiRequestError, billingErrorCode, readApiError } from '../infrastructure/api/api-errors';
import { readSseStream } from '../infrastructure/api/sse';
import {
  AUTO_MODEL,
  buildModelOptions,
  creditHealth,
  creditPercent,
  formatContextWindow,
  formatCredits,
  normalizeBillingOverview,
  normalizeModelCatalog,
  selectedOptionValue,
} from '../features/models/utils/model-options';

const model = (over: Record<string, unknown>) => ({
  id: 'm', display_name: 'M', provider: 'openai', description: null, context_window: 128_000, capabilities: [],
  is_premium: false, is_default: false, locked: false, required_plan: null, credits_per_typical_request: 1, ...over,
});

const catalog = () => normalizeModelCatalog({
  plan: { id: 'free', name: 'Free' },
  default: 'small',
  selected: null,
  models: [
    model({ id: 'q', display_name: 'Qwen Flash', provider: 'qwen' }),
    model({ id: 'o', display_name: 'GPT Small', provider: 'openai' }),
    model({ id: 'small', display_name: 'Tiny', provider: 'zeta-ai' }),
    model({ id: 'c', display_name: 'Claude Big', provider: 'anthropic', is_premium: true, locked: true, required_plan: { id: 'pro', name: 'Pro' } }),
  ],
});

describe('model picker options', () => {
  it('puts Auto first, then models grouped by provider in a stable order, unknown providers last', () => {
    const options = buildModelOptions(catalog());
    expect(options.map((option) => option.value)).toEqual(['auto', 'o', 'c', 'q', 'small']);
    expect(options.map((option) => option.group)).toEqual([undefined, 'OpenAI', 'Anthropic', 'Qwen', 'Zeta-ai']);
  });

  it('describes what Auto resolves to for the plan', () => {
    expect(buildModelOptions(catalog())[0]!.description).toContain('Tiny');
  });

  it('keeps locked models visible with the plan that unlocks them', () => {
    const locked = buildModelOptions(catalog()).find((option) => option.value === 'c')!;
    expect(locked).toMatchObject({ locked: true, premium: true, requiredPlan: 'Pro', meta: 'Anthropic · 128K' });
  });

  it('falls back to Auto when the saved model is gone or no longer included in the plan', () => {
    expect(selectedOptionValue(catalog(), 'o')).toBe('o');
    expect(selectedOptionValue(catalog(), 'c')).toBe(AUTO_MODEL);
    expect(selectedOptionValue(catalog(), 'removed-model')).toBe(AUTO_MODEL);
    expect(selectedOptionValue(catalog(), 'auto')).toBe(AUTO_MODEL);
  });
});

describe('formatting', () => {
  it('abbreviates context windows', () => {
    expect(formatContextWindow(128_000)).toBe('128K');
    expect(formatContextWindow(200_000)).toBe('200K');
    expect(formatContextWindow(1_000_000)).toBe('1M');
    expect(formatContextWindow(1_048_576)).toBe('1M');
    expect(formatContextWindow(2_000_000)).toBe('2M');
    expect(formatContextWindow(null)).toBeNull();
  });

  it('formats credits compactly', () => {
    expect(formatCredits(0)).toBe('0');
    expect(formatCredits(-3)).toBe('0');
    expect(formatCredits(12.34)).toBe('12.3');
    expect(formatCredits(1234.6)).toBe('1,235');
  });

  it('classifies the balance and clamps the bar', () => {
    expect(creditHealth(0, 100)).toBe('empty');
    expect(creditHealth(10, 100)).toBe('low');
    expect(creditHealth(60, 100)).toBe('ok');
    expect(creditPercent(150, 100)).toBe(100);
    expect(creditPercent(-5, 100)).toBe(0);
    expect(creditPercent(25, 100)).toBe(25);
    expect(creditPercent(5, 0)).toBe(100);
  });
});

describe('untrusted payloads', () => {
  it('drops malformed models instead of breaking the picker', () => {
    const result = normalizeModelCatalog({ plan: {}, models: [null, 'x', { id: 'a' }, model({ id: 'ok' })] });
    expect(result.models.map((entry) => entry.id)).toEqual(['ok']);
    expect(result.plan).toEqual({ id: 'free', name: 'Free' });
    expect(normalizeModelCatalog(undefined).models).toEqual([]);
  });

  it('parses the billing overview and rejects broken ones', () => {
    const overview = normalizeBillingOverview({
      plan: { id: 'pro', name: 'Pro', price_egp_monthly: 415, price_usd_monthly: 7 }, status: 'active', period_end: '2026-12-01T00:00:00+00:00',
      credits: { balance: 40.5, monthly_allowance: 100 }, premium: { used: 1, cap: 10 },
    });
    expect(overview).toMatchObject({ plan: { price_egp_monthly: 415, price_usd_monthly: 7 }, credits: { balance: 40.5, monthly_allowance: 100 }, premium: { used: 1, cap: 10 } });
    expect(normalizeBillingOverview({ plan: { id: 'pro' }, credits: { balance: 'lots' } })).toBeNull();
    expect(normalizeBillingOverview(null)).toBeNull();
  });
});

describe('billing errors', () => {
  it('reads the code and required plan from an HTTP error body', async () => {
    const response = new Response(JSON.stringify({ error: { code: 'model_not_in_plan', message: 'Not in your plan.', required_plan: 'pro' } }), { status: 403 });
    const error = await readApiError(response, 'Failed');
    expect(error).toMatchObject({ status: 403, code: 'model_not_in_plan', requiredPlan: 'pro', message: 'Not in your plan.' });
    expect(billingErrorCode(error)).toBe('model_not_in_plan');
  });

  it('does not treat ordinary failures as billing errors', async () => {
    const error = await readApiError(new Response(JSON.stringify({ detail: 'Nope' }), { status: 500 }), 'Failed');
    expect(billingErrorCode(error)).toBeNull();
    expect(billingErrorCode(new Error('x'))).toBeNull();
    expect(billingErrorCode(new ApiRequestError('x', 402, 'something_else'))).toBeNull();
  });

  const sse = (...events: object[]) => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), { status: 200 });

  it('keeps status and code for an out-of-credits error that arrives mid-stream', async () => {
    const response = sse({ type: 'error', code: 'insufficient_credits', message: 'You have run out of credits.', retryable: false });
    const error = await readSseStream(response, () => undefined).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ status: 402, code: 'insufficient_credits', message: 'You have run out of credits.' });
    expect(billingErrorCode(error)).toBe('insufficient_credits');
  });

  it('still throws a plain error for other in-stream failures', async () => {
    const error = await readSseStream(sse({ type: 'error', code: 'SUMMARY_FAILED', message: 'Provider down' }), () => undefined).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ApiRequestError);
    expect((error as Error).message).toBe('Provider down');
  });

  it('delivers deltas that arrive before the error', async () => {
    const seen: string[] = [];
    await readSseStream(
      sse({ type: 'delta', text: 'Hi' }, { type: 'error', code: 'premium_cap_reached', message: 'Cap reached' }),
      (event) => { if (event.type === 'delta') seen.push(String(event.text)); },
    ).catch(() => undefined);
    expect(seen).toEqual(['Hi']);
  });
});

describe('what an error offers the user', () => {
  it('sends credit and premium-cap refusals to plans and credits', async () => {
    const { errorAction } = await import('../features/models/utils/error-action');
    const out = errorAction(new ApiRequestError('x', 402, 'insufficient_credits'), true);
    expect(out).toEqual({ kind: 'plans', label: 'View plans & credits', path: '/account/billing' });
    expect(errorAction(new ApiRequestError('x', 402, 'premium_cap_reached'), true)).toMatchObject({ path: '/account/billing' });
  });

  it('sends plan, limit and feature refusals to the pricing page', async () => {
    const { errorAction } = await import('../features/models/utils/error-action');
    for (const [status, code] of [[403, 'model_not_in_plan'], [402, 'plan_limit_reached'], [403, 'feature_not_in_plan']] as const) {
      expect(errorAction(new ApiRequestError('x', status, code), true)).toEqual({ kind: 'plans', label: 'See plans', path: '/pricing' });
    }
  });

  it('asks a signed-out user who hit the guest limit to sign in, and only them', async () => {
    const { errorAction } = await import('../features/models/utils/error-action');
    const limited = new ApiRequestError('Sign in to keep using AI features', 429);
    expect(errorAction(limited, false)).toEqual({ kind: 'signin', label: 'Sign in' });
    expect(errorAction(limited, true)).toBeNull();
  });

  it('offers nothing for ordinary failures', async () => {
    const { errorAction } = await import('../features/models/utils/error-action');
    expect(errorAction(new Error('boom'), true)).toBeNull();
    expect(errorAction(new ApiRequestError('down', 503), false)).toBeNull();
    expect(errorAction(null, false)).toBeNull();
  });
});
