import { describe, expect, it } from 'vitest';
import { cancelSubscription } from './cancel-subscription';

const reply = (status: number, body: unknown, seen: [string, RequestInit | undefined][] = []) =>
  (async (url: RequestInfo | URL, init?: RequestInit) => {
    seen.push([String(url), init]);
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;

describe('cancelling a subscription', () => {
  it('posts as the signed-in user', async () => {
    const seen: [string, RequestInit | undefined][] = [];
    await cancelSubscription('token-1', 'https://api.test/api/v1', reply(200, { status: 'cancelled' }, seen));
    expect(seen[0]![0]).toBe('https://api.test/api/v1/billing/cancel');
    expect(seen[0]![1]).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer token-1' } });
  });

  it('shows the reason the API gave when nothing was cancelled', async () => {
    const failed = cancelSubscription('t', 'x', reply(502, { error: { message: 'The payment provider could not be reached.' } }));
    await expect(failed).rejects.toThrow('could not be reached');
  });

  it('still fails clearly when the answer carries no reason', async () => {
    await expect(cancelSubscription('t', 'x', reply(500, 'oops'))).rejects.toThrow('could not cancel');
  });
});
