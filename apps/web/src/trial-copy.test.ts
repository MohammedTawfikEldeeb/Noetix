import { describe, expect, it } from 'vitest';
import catalog from '../../backend/app/services/billing/catalog.json?raw';
import site from './site.tsx?raw';

// The pricing FAQ states the trial's limits in words, so it must follow the catalog.
describe('trial limits on the pricing page', () => {
  it('match the billing catalog', () => {
    const plans = (JSON.parse(catalog) as { plans: Array<{ id: string; limits: Record<string, { limit: number | null }> }> }).plans;
    const limits = plans.find((plan) => plan.id === 'trial')!.limits;
    expect(site).toContain(
      `in total ${limits.premium_credits.limit} premium credits for the advanced models, ${limits.basic_summaries.limit} summaries, `
      + `${limits.chat_messages.limit} chat messages, ${limits.note_drafts.limit} AI note drafts and ${limits.transcripts.limit} video transcripts`,
    );
  });
});
