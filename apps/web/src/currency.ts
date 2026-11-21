import { useSyncExternalStore } from 'react';

export type Currency = 'USD' | 'EGP';

const KEY = 'noetix.currency';

/** Egypt first by time zone, then by browser language; everyone else sees dollars. */
export function detectCurrency(): Currency {
  try {
    if (Intl.DateTimeFormat().resolvedOptions().timeZone === 'Africa/Cairo') return 'EGP';
  } catch { /* unsupported: fall through to language */ }
  const languages = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];
  return languages.some((language) => /-EG$/i.test(language ?? '')) ? 'EGP' : 'USD';
}

function readInitial(): Currency {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'USD' || saved === 'EGP') return saved;
  } catch { /* storage blocked: detect instead */ }
  return detectCurrency();
}

let current: Currency = readInitial();
const listeners = new Set<() => void>();

export function setCurrency(next: Currency): void {
  current = next;
  try { localStorage.setItem(KEY, next); } catch { /* the choice just will not persist */ }
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** Shared across every price on the page, so the toggle moves them all together. */
export function useCurrency(): [Currency, (next: Currency) => void] {
  return [useSyncExternalStore(subscribe, () => current, () => 'USD' as Currency), setCurrency];
}

export interface Priced { price_usd_monthly: number | null; price_egp_monthly: number | null }

const group = (value: number) => Math.round(value).toLocaleString('en-US');

/** The headline price in the chosen currency, falling back to dollars when no EGP price exists. */
export function priceParts(plan: Priced, currency: Currency): { symbol: string; amount: string; code: Currency } {
  if (currency === 'EGP' && plan.price_egp_monthly != null) return { symbol: 'EGP', amount: group(plan.price_egp_monthly), code: 'EGP' };
  return { symbol: '$', amount: String(plan.price_usd_monthly ?? 0), code: 'USD' };
}

/** The other currency, as a quiet second line. Null when there is nothing meaningful to add. */
export function alternatePrice(plan: Priced, shown: Currency): string | null {
  if (shown === 'EGP' && plan.price_usd_monthly != null) return `≈ $${plan.price_usd_monthly} USD`;
  if (shown === 'USD' && plan.price_egp_monthly != null) return `≈ ${group(plan.price_egp_monthly)} EGP`;
  return null;
}

export function priceText(plan: Priced, currency: Currency): string {
  const { symbol, amount } = priceParts(plan, currency);
  return symbol === '$' ? `$${amount}` : `${symbol} ${amount}`;
}
