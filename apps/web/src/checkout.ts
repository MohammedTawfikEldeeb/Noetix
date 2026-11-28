import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { trackEvent } from './analytics';
import { getApiBase } from './PreferencesPage';
import type { Currency } from './currency';

export interface CheckoutState {
  start: (planId: string) => void;
  pendingPlanId: string | null;
  error: string | null;
}

const FALLBACK = 'We couldn’t start checkout. Please try again in a moment.';

/** Asks the backend for a hosted checkout and sends the browser there. The page never sees keys. */
export function useCheckout(session: Session | null, currency: Currency): CheckoutState {
  const [pendingPlanId, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const token = session?.access_token;

  // Coming back with the browser's Back button restores this page frozen mid-click.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => { if (event.persisted) setPending(null); };
    window.addEventListener('pageshow', reset);
    return () => window.removeEventListener('pageshow', reset);
  }, []);

  const start = useCallback((planId: string) => {
    if (!token || pendingPlanId) return;
    setPending(planId);
    setError(null);
    void (async () => {
      let message = FALLBACK;
      try {
        const response = await fetch(`${getApiBase()}/billing/checkout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ plan_id: planId, currency }),
        });
        const body = (await response.json().catch(() => null)) as { checkout_url?: unknown; error?: { message?: string } } | null;
        if (response.ok && typeof body?.checkout_url === 'string') {
          trackEvent('checkout_started', { plan_id: planId, currency });
          window.location.assign(body.checkout_url); // stay "pending" while the browser leaves
          return;
        }
        message = body?.error?.message ?? message;
      } catch { /* offline or the API is down: show the fallback */ }
      setError(message);
      setPending(null);
    })();
  }, [token, pendingPlanId, currency]);

  return { start, pendingPlanId, error };
}
