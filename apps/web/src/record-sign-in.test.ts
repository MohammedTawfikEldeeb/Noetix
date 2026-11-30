import { describe, expect, it, vi } from 'vitest';
import { recordSignIn, type SignIn } from './record-sign-in';

const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) };
};
const session = (signedInAt: string): SignIn => ({ access_token: 'token', user: { id: 'user-1', last_sign_in_at: signedInAt } });
const reply = (status: number) => vi.fn(async () => new Response('{}', { status })) as unknown as typeof fetch;

describe('reporting a sign-in to the API', () => {
  it('calls the session endpoint with the access token', async () => {
    const request = reply(200);
    await recordSignIn(session('2026-11-30T10:00:00Z'), 'https://api.test/api/v1', memory(), request);
    expect(request).toHaveBeenCalledWith('https://api.test/api/v1/auth/session', { method: 'POST', headers: { Authorization: 'Bearer token' } });
  });

  it('reports each sign-in once, including simultaneous auth events and reloads', async () => {
    const request = reply(200);
    const store = memory();
    const first = session('2026-11-30T10:00:00Z');
    await Promise.all([recordSignIn(first, '', store, request), recordSignIn(first, '', store, request)]);
    await recordSignIn(first, '', store, request);
    expect(request).toHaveBeenCalledTimes(1);
    await recordSignIn(session('2026-11-30T11:00:00Z'), '', store, request);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('tries again after a refused or failed call', async () => {
    const store = memory();
    const first = session('2026-11-30T10:00:00Z');
    await recordSignIn(first, '', store, reply(503));
    await recordSignIn(first, '', store, vi.fn(async () => { throw new TypeError('offline'); }) as unknown as typeof fetch);
    const request = reply(200);
    await recordSignIn(first, '', store, request);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
