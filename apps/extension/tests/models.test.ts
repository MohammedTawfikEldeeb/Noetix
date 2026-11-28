import { describe, expect, it } from 'vitest';
import { ApiRequestError, billingErrorCode, readApiError } from '../infrastructure/api/api-errors';
import { readSseStream } from '../infrastructure/api/sse';
import {
  AUTO_MODEL,
  buildModelOptions,
  quotaHealth,
  quotaPercent,
  formatContextWindow,
  quotaShortText,
  quotaValueText,
  normalizeEntitlements,
  normalizeModelCatalog,
  selectedOptionValue,
} from '../features/models/utils/model-options';
import { upgradeCopy } from '../features/models/utils/upgrade-copy';

const model = (over: Record<string, unknown>) => ({
  id: 'm', display_name: 'M', provider: 'openai', description: null, context_window: 128_000, capabilities: [],
  tier: 'basic', is_premium: false, is_default: false, locked: false, required_plan: null, quota_key: null, credits: 0, ...over,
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
  it('puts Auto first, then every included model together, then locked ones', () => {
    const options = buildModelOptions(catalog());
    expect(options.map((option) => option.value)).toEqual(['auto', 'q', 'o', 'small', 'c']);
    expect(options.map((option) => option.group)).toEqual([undefined, 'Included in Free', 'Included in Free', 'Included in Free', 'Pro plan']);
    expect(options.map((option) => option.provider)).toEqual([undefined, 'Qwen', 'OpenAI', 'Zeta-ai', 'Anthropic']);
  });

  it('orders locked sections from the cheapest plan up', () => {
    const locked = (id: string, plan: string) => model({ id, locked: true, required_plan: { id: plan, name: plan } });
    const options = buildModelOptions(normalizeModelCatalog({ plan: { id: 'free', name: 'Free' }, models: [locked('u', 'ultimate'), locked('s', 'starter'), locked('p', 'pro')] }));
    expect(options.map((option) => option.value)).toEqual(['auto', 's', 'p', 'u']);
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

describe('model speed', () => {
  it('keeps what the backend says and claims nothing otherwise', () => {
    const options = buildModelOptions(normalizeModelCatalog({
      plan: { id: 'free', name: 'Free' },
      models: [model({ id: 'f', speed: 'fast' }), model({ id: 't', speed: 'thinking' }), model({ id: 'u', speed: 'turbo' })],
    }));
    expect(options.slice(1).map((option) => option.speed)).toEqual(['fast', 'thinking', undefined]);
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

  const quota = (over: Record<string, unknown> = {}) => ({
    key: 'chat_messages', label: 'AI chat messages', noun: 'messages', text: '20 / month',
    limit: 20, period: 'month', used: 0, remaining: 20, unlimited: false, included: true,
    resets_at: null, required_plan: null, ...over,
  });

  it('reads an allowance as plain words', () => {
    expect(quotaValueText(quota({ used: 5, remaining: 15 }))).toBe('15 of 20 left');
    expect(quotaValueText(quota({ unlimited: true, limit: null }))).toBe('Unlimited');
    expect(quotaValueText(quota({ included: false, limit: 0 }))).toBe('Not included');
    expect(quotaValueText(quota({ limit: 5000, remaining: 1234 }))).toBe('1,234 of 5,000 left');
  });

  it('shortens an allowance for the model chip', () => {
    expect(quotaShortText(quota({ remaining: 7 }))).toBe('7 left');
    expect(quotaShortText(quota({ remaining: 0 }))).toBe('None left');
    expect(quotaShortText(quota({ unlimited: true, limit: null }))).toBe('Unlimited');
    expect(quotaShortText(undefined)).toBeNull();
  });

  it('warns as an allowance runs low and never worries about an unlimited one', () => {
    expect(quotaHealth(quota({ remaining: 0 }))).toBe('empty');
    expect(quotaHealth(quota({ remaining: 2, used: 18 }))).toBe('low');
    expect(quotaHealth(quota({ remaining: 12, used: 8 }))).toBe('ok');
    expect(quotaHealth(quota({ unlimited: true, limit: null, remaining: null, used: 9999 }))).toBe('ok');
    expect(quotaHealth(quota({ included: false, limit: 0, remaining: 0 }))).toBe('empty');
  });

  it('fills the bar by what has been used', () => {
    expect(quotaPercent(quota({ used: 5 }))).toBe(25);
    expect(quotaPercent(quota({ used: 99 }))).toBe(100);
    expect(quotaPercent(quota({ unlimited: true, limit: null }))).toBe(0);
  });

  it('parses the entitlements body and rejects broken ones', () => {
    const body = normalizeEntitlements({
      plan: { id: 'pro', name: 'Pro' },
      quotas: [
        { key: 'basic_summaries', label: 'Page & video summaries', noun: 'summaries', text: '800 / month', limit: 800, period: 'month', used: 12, remaining: 788, unlimited: false, included: true, resets_at: null, required_plan: null },
        { key: 'broken' },
        'nonsense',
      ],
      features: [{ key: 'export_notion', label: 'Notion export', included: true, required_plan: null }, null],
    });
    expect(body).toMatchObject({ plan: { id: 'pro', name: 'Pro' } });
    expect(body?.quotas).toHaveLength(1);
    expect(body?.quotas[0]).toMatchObject({ key: 'basic_summaries', used: 12, remaining: 788 });
    expect(body?.features).toHaveLength(1);
    expect(normalizeEntitlements({ quotas: [] })).toBeNull();
    expect(normalizeEntitlements(null)).toBeNull();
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

  it('keeps status and code for a used-up allowance that arrives mid-stream', async () => {
    const response = sse({ type: 'error', code: 'plan_limit_reached', message: 'You have used your 3 summaries a day.', retryable: false });
    const error = await readSseStream(response, () => undefined).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ status: 402, code: 'plan_limit_reached', message: 'You have used your 3 summaries a day.' });
    expect(billingErrorCode(error)).toBe('plan_limit_reached');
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
      sse({ type: 'delta', text: 'Hi' }, { type: 'error', code: 'plan_limit_reached', message: 'Allowance used up' }),
      (event) => { if (event.type === 'delta') seen.push(String(event.text)); },
    ).catch(() => undefined);
    expect(seen).toEqual(['Hi']);
  });
});

describe('what an error offers the user', () => {
  it('sends a used-up allowance to the page that shows what is left', async () => {
    const { errorAction } = await import('../features/models/utils/error-action');
    const out = errorAction(new ApiRequestError('x', 402, 'plan_limit_reached'), true);
    expect(out).toEqual({ kind: 'plans', label: 'View your plan usage', path: '/account/billing' });
  });

  it('sends model and feature refusals to the pricing page', async () => {
    const { errorAction } = await import('../features/models/utils/error-action');
    for (const [status, code] of [[403, 'model_not_in_plan'], [403, 'feature_not_in_plan']] as const) {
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


describe('premium credits', () => {
  it('shows what one use of a model costs beside it', () => {
    const options = buildModelOptions(normalizeModelCatalog({
      plan: { id: 'pro', name: 'Pro' }, default: null,
      models: [model({ id: 's', display_name: 'Sonnet', credits: 5 }), model({ id: 'f', display_name: 'Flash', credits: 1 }), model({ id: 'b' })],
    }));
    expect(options.slice(1).map((option) => option.meta)).toEqual(['OpenAI · 128K · 5 credits', 'OpenAI · 128K · 1 credit', 'OpenAI · 128K']);
  });

  it('treats a pool too small for the next use as empty', () => {
    const pool = normalizeEntitlements({
      plan: { id: 'pro', name: 'Pro' },
      quotas: [{ key: 'premium_credits', limit: 300, used: 288, remaining: 12 }],
    })!.quotas[0]!;
    expect(quotaShortText(pool)).toBe('12 credits left');
    expect(quotaHealth(pool, 5)).toBe('low');
    expect(quotaHealth(pool, 20)).toBe('empty');
  });

  it('says what a request needs when some credits are left but not enough', async () => {
    const message = 'This needs 20 premium credits and you have 12 left.';
    const error = await readApiError(new Response(JSON.stringify({
      error: { code: 'plan_limit_reached', message, limit: 300, used: 288, amount: 20, limit_label: 'premium credits', period: 'month' },
    }), { status: 402 }), 'Failed');
    const copy = upgradeCopy(error.quota, error.message);
    expect(copy.title).toBe('Not enough credits for this');
    expect(copy.detail).toContain(message);
  });
});
