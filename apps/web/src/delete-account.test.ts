import { describe, expect, it, vi } from 'vitest';
import { rememberPendingDeletion, requestAccountDeletion, resumePendingDeletion } from './delete-account';

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
};
const reply = (status: number, body: unknown = null) =>
  vi.fn(async () => new Response(status === 204 ? null : JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('deleting an account from the website', () => {
  it('sends the confirmation with the access token', async () => {
    const request = reply(204);
    expect(await requestAccountDeletion('token', 'https://api.test/api/v1', request)).toBe('deleted');
    expect(request).toHaveBeenCalledWith('https://api.test/api/v1/auth/account', {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmation: 'DELETE' }),
    });
  });

  it('asks for a new sign-in when the API wants a recent one', async () => {
    expect(await requestAccountDeletion('token', '', reply(403, { detail: 'Sign in again' }))).toBe('sign-in-again');
  });

  it('shows why the API kept the account', async () => {
    await expect(requestAccountDeletion('token', '', reply(502, { detail: 'Your account was not deleted.' })))
      .rejects.toThrow('Your account was not deleted.');
  });

  it('offers to finish only to the account that asked, and only once', () => {
    const store = memory();
    rememberPendingDeletion('me', store);
    expect(resumePendingDeletion('?confirmDelete=1', 'me', store)).toBe('confirm');
    expect(resumePendingDeletion('?confirmDelete=1', 'me', store)).toBe('none');
    rememberPendingDeletion('me', store);
    expect(resumePendingDeletion('?confirmDelete=1', 'someone-else', store)).toBe('other-account');
  });

  it('does nothing for a link nobody started a deletion from', () => {
    expect(resumePendingDeletion('?confirmDelete=1', 'me', memory())).toBe('none');
    expect(resumePendingDeletion('', 'me', memory())).toBe('none');
  });
});
