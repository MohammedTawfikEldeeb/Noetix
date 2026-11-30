/** Stops the subscription from renewing (`POST /billing/cancel`). The paid period stays usable. */
export async function cancelSubscription(
  token: string,
  apiBase: string,
  request: typeof fetch = (input, init) => fetch(input, init),
): Promise<void> {
  const response = await request(`${apiBase}/billing/cancel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.ok) return;
  const body = await response.json().catch(() => null) as { error?: { message?: unknown } } | null;
  const message = body?.error?.message;
  throw new Error(typeof message === 'string' ? message : 'We could not cancel your subscription. Try again in a minute.');
}
