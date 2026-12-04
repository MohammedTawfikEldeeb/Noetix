import { describe, expect, it } from 'vitest';
import { loadTrialWelcome, markTrialWelcomeSeen } from './trial-welcome';

const memory = () => {
  const items = new Map<string, string>();
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => { items.set(key, value); } };
};
const api = (trial: unknown) => async (url: string) => new Response(JSON.stringify(
  url.endsWith('/billing/me') ? { trial } : { quotas: [
    { key: 'premium_credits', limit: 20 }, { key: 'basic_summaries', limit: 50 }, { key: 'chat_messages', limit: 50 },
    { key: 'note_drafts', limit: 20 }, { key: 'transcripts', limit: 50 },
  ] },
));

describe('trial welcome', () => {
  const running = { days_left: 7, ends_at: '2026-12-11T10:00:00+00:00' };

  it('says what a running trial gives, once per account', async () => {
    const store = memory();
    const found = await loadTrialWelcome('t', 'user-a', '/api', store, api(running));
    expect(found).toMatchObject({ daysLeft: 7, credits: 20, summaries: 50, chats: 50, noteDrafts: 20, transcripts: 50 });
    markTrialWelcomeSeen('user-a', store);
    expect(await loadTrialWelcome('t', 'user-a', '/api', store, api(running))).toBeNull();
    expect(await loadTrialWelcome('t', 'user-b', '/api', store, api(running))).not.toBeNull();
  });

  it('stays quiet without a trial or when the API fails', async () => {
    expect(await loadTrialWelcome('t', 'u', '/api', memory(), api(null))).toBeNull();
    expect(await loadTrialWelcome('t', 'u', '/api', memory(), async () => new Response('', { status: 500 }))).toBeNull();
    expect(await loadTrialWelcome('t', 'u', '/api', memory(), async () => { throw new Error('offline'); })).toBeNull();
  });
});
