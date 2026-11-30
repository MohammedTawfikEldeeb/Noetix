import { describe, expect, it } from 'vitest';
import { buildModelOptions, normalizeModelCatalog, normalizeQuotas, quotaForModel, quotaShortText, selectedOptionValue } from './model-options';

const catalog = normalizeModelCatalog({
  plan: { id: 'starter', name: 'Starter' },
  default: 'basic',
  models: [
    { id: 'deep', display_name: 'Deep', provider: 'openai', locked: true, required_plan: { id: 'ultimate', name: 'Ultimate' } },
    { id: 'smart', display_name: 'Smart', provider: 'anthropic', locked: true, required_plan: { id: 'pro', name: 'Pro' }, quota_key: 'premium_credits', credits: 5 },
    { id: 'basic', display_name: 'Basic', provider: 'openai', context_window: 128000 },
    { display_name: 'No id', provider: 'openai' },
  ],
});

describe('the library model list', () => {
  it('puts Auto first, then the plan’s models, then locked ones by the cheapest plan', () => {
    expect(buildModelOptions(catalog).map((option) => [option.value, option.group])).toEqual([
      ['auto', undefined], ['basic', 'Included in Starter'], ['smart', 'Pro plan'], ['deep', 'Ultimate plan'],
    ]);
  });

  it('falls back to Auto for a model that is locked or gone', () => {
    expect(selectedOptionValue(catalog, 'basic')).toBe('basic');
    expect(selectedOptionValue(catalog, 'smart')).toBe('auto');
    expect(selectedOptionValue(catalog, 'removed')).toBe('auto');
  });

  it('shows what is left of the allowance the model spends', () => {
    const quotas = normalizeQuotas({ quotas: [
      { key: 'chat_messages', used: 1, limit: 200, remaining: 199 },
      { key: 'premium_credits', used: 0, limit: 50, remaining: 50 },
      { key: 'broken' },
    ] });
    const model = (id: string) => catalog.models.find((entry) => entry.id === id);
    expect(quotaShortText(quotaForModel(quotas, model('basic'), 'chat_messages'))).toBe('199 left');
    expect(quotaShortText(quotaForModel(quotas, model('smart'), 'chat_messages'))).toBe('50 credits left');
  });
});
