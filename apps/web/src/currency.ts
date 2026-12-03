import { useSyncExternalStore } from 'react';

export type Currency = 'USD' | 'EGP';

/** Egypt first by time zone, then by browser language; everyone else sees dollars.
 *
 * This is the only thing that decides what a visitor sees and pays with: no toggle, no stored
 * override. Egypt-detected visitors see EGP and pay via Paymob (30-day passes); everyone else
 * sees USD and pays via Whop (monthly recurring subscriptions). */
export function detectCurrency(): Currency {
  try {
    if (Intl.DateTimeFormat().resolvedOptions().timeZone === 'Africa/Cairo') return 'EGP';
  } catch { /* unsupported: fall through to language */ }
  const languages = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];
  return languages.some((language) => /-EG$/i.test(language ?? '')) ? 'EGP' : 'USD';
}

const detected: Currency = detectCurrency();
const neverChanges = () => () => {};

/** The visitor's currency. Decided once from their locale; every price on the page shares it.
 *
 * Prerendered pages are built in dollars, wherever the build runs. Hydration starts from that
 * same value and React switches to the visitor's own currency right after. */
export function useCurrency(): Currency {
  return useSyncExternalStore(neverChanges, () => detected, () => 'USD');
}

export interface Priced { price_usd_monthly: number | null; price_egp_monthly: number | null }

const group = (value: number) => Math.round(value).toLocaleString('en-US');

/** The headline price in the chosen currency, falling back to dollars when no EGP price exists. */
export function priceParts(plan: Priced, currency: Currency): { symbol: string; amount: string; code: Currency } {
  if (currency === 'EGP' && plan.price_egp_monthly != null) return { symbol: 'EGP', amount: group(plan.price_egp_monthly), code: 'EGP' };
  return { symbol: '$', amount: String(plan.price_usd_monthly ?? 0), code: 'USD' };
}

/** Kept for compatibility; visitors only ever see their own regional currency. */
export function alternatePrice(_plan: Priced, _shown: Currency): string | null {
  return null;
}

export function priceText(plan: Priced, currency: Currency): string {
  const { symbol, amount } = priceParts(plan, currency);
  return symbol === '$' ? `$${amount}` : `${symbol} ${amount}`;
}
