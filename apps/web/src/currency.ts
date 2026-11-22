export type Currency = 'USD' | 'EGP';

/** Egypt first by time zone, then by browser language; everyone else sees dollars.
 *
 * This is the only thing that decides what a visitor sees: no toggle, no stored override.
 * What actually gets charged is separate and unaffected by this — card payments (Whop) always
 * charge price_usd_monthly regardless of the displayed currency; a future EGP-native payment
 * method would charge price_egp_monthly to the same Egypt-detected visitors this selects. */
export function detectCurrency(): Currency {
  try {
    if (Intl.DateTimeFormat().resolvedOptions().timeZone === 'Africa/Cairo') return 'EGP';
  } catch { /* unsupported: fall through to language */ }
  const languages = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];
  return languages.some((language) => /-EG$/i.test(language ?? '')) ? 'EGP' : 'USD';
}

const detected: Currency = detectCurrency();

/** The visitor's currency. Decided once from their locale; every price on the page shares it. */
export function useCurrency(): Currency {
  return detected;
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
