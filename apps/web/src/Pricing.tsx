import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, Check, Crown, Loader2, Minus, RefreshCw, Rocket, Sparkles, Zap } from 'lucide-react';
import { getApiBase } from './api-base';
import type { CheckoutState } from './checkout';
import { priceParts, priceText, useCurrency, type Currency } from './currency';
import './pricing.css';

/** One metered feature on a plan, with the wording the backend chose for its cap. */
export interface PlanQuota {
  key: string;
  label: string;
  noun: string;
  limit: number | null;
  period: 'day' | 'week' | 'month' | 'total';
  unlimited: boolean;
  included: boolean;
  /** "800 / month", "3 / day", "Unlimited", "Not included". */
  text: string;
  /** The models this allowance buys, named rather than called "premium". */
  models: string[];
  models_text: string | null;
}

export interface PlanFeature {
  key: string;
  label: string;
  included: boolean;
}

/** One entry of GET /plans. Everything on the page comes from here, so a catalog change needs no frontend edit. */
export interface PlanCardData {
  fair_use_daily_ai_actions?: number | null;
  id: string;
  name: string;
  description: string | null;
  badge: string | null;
  price_usd_monthly: number | null;
  price_egp_monthly: number | null;
  quotas: PlanQuota[];
  features: PlanFeature[];
  default_model: { id: string; display_name: string } | null;
  models: {
    total: number;
    providers: string[];
    tiers: { tier: string; label: string; count: number; names: string[] }[];
  };
}

export type EgpMode = 'local_pass' | 'card_subscription';
type PlansState = { plans: PlanCardData[] | null; failed: boolean; egpMode: EgpMode };
const PlansCtx = createContext<PlansState>({ plans: null, failed: false, egpMode: 'local_pass' });

export function PlansProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<PlansState>({ plans: null, failed: false, egpMode: 'local_pass' });
  useEffect(() => {
    let active = true;
    fetch(`${getApiBase()}/plans`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((body: { plans?: PlanCardData[]; egp_mode?: string }) => {
        if (active) {
          const egpMode: EgpMode = body.egp_mode === 'card_subscription' ? 'card_subscription' : 'local_pass';
          setState({ plans: Array.isArray(body.plans) ? body.plans : [], failed: !Array.isArray(body.plans), egpMode });
        }
      })
      .catch(() => { if (active) setState({ plans: null, failed: true, egpMode: 'local_pass' }); });
    return () => { active = false; };
  }, []);
  return <PlansCtx.Provider value={state}>{children}</PlansCtx.Provider>;
}

export function usePlans(): PlansState {
  return useContext(PlansCtx);
}

const ICONS = [Sparkles, Zap, Rocket, Crown];
/** The plan a new account tries for 7 days (the backend's hidden `trial` plan has its models). */
const TRIAL_OF = 'pro';
const CREDITS_NOTE =
  'Limits count the thing itself, except premium credits: each use of an Advanced or Deep model spends that model’s credits, once more for every extra 30,000 tokens of a very long source or conversation.';
const price = (plan: PlanCardData) => (plan.price_usd_monthly ?? 0);
const quota = (plan: PlanCardData, key: string) => plan.quotas.find((row) => row.key === key);

interface FeatureItem { node: ReactNode; off?: boolean }

/**
 * A card lists every quota as a plain count of the thing itself, then the on/off features.
 * The label, the number and its wording all come from /plans, so the copy lives in one place.
 */
function features(plan: PlanCardData): FeatureItem[] {
  const items: FeatureItem[] = plan.quotas.map((row) => ({
    // A row the plan does not include needs no number: the ✗ beside it already says so.
    node: row.included ? (
      <>
        <strong>{row.text}</strong> {row.noun}
        {row.models_text && <em className="plan-models">{row.models_text}</em>}
      </>
    ) : (
      <>{row.label}</>
    ),
    off: !row.included,
  }));
  for (const feature of plan.features) {
    items.push({ node: <>{feature.label}</>, off: !feature.included });
  }
  return items;
}

function PlanSkeleton() {
  return (
    <div className="plan-grid" aria-busy="true" aria-label="Loading plans">
      {[0, 1, 2, 3].map((i) => <div key={i} className="plan-card plan-skeleton"><i /><i /><i /><i /><i /></div>)}
    </div>
  );
}

export interface PlanChange { url: string | null }

/**
 * The plan cards. Paid plans start a hosted checkout in the visitor's regional currency
 * (EGP via Paymob 30-day passes in Egypt, USD via Whop monthly subscriptions elsewhere).
 * `change` is set for someone already on an auto-renewing paid plan. They can renew early or
 * upgrade through a new checkout; a cheaper plan goes through their subscription page instead,
 * so the time already paid for is not thrown away.
 */
export function PlanGrid({ currentPlanId, signedIn, storeUrl, checkout, change, billingHref, chosenPlanId }: {
  currentPlanId?: string | null; signedIn: boolean; storeUrl?: string; checkout?: CheckoutState; change?: PlanChange;
  /** When set, a signed-in paid plan links here instead of starting a checkout (the public pricing page). */
  billingHref?: (planId: string) => string;
  chosenPlanId?: string | null;
}) {
  const { plans, failed, egpMode } = usePlans();
  const currency = useCurrency();
  if (failed) return <p className="plan-error" role="alert">We couldn’t load the plans just now. Please refresh in a moment.</p>;
  if (!plans) return <PlanSkeleton />;
  const currentIndex = plans.findIndex((plan) => plan.id === currentPlanId);
  const fairUse = plans.find((plan) => plan.fair_use_daily_ai_actions)?.fair_use_daily_ai_actions ?? null;
  const currentPrice = currentIndex >= 0 ? price(plans[currentIndex]!) : 0;
  const isEgp = currency === 'EGP';
  const isLocalPass = isEgp && egpMode === 'local_pass';
  const showRenewFootnote = !billingHref && (Boolean(change) || Boolean(currentPlanId && currentPlanId !== 'free' && currentPlanId !== 'trial'));
  const checkoutButton = (plan: PlanCardData, tone: string, label: ReactNode) => {
    const pending = checkout?.pendingPlanId === plan.id;
    return (
      <button type="button" className={`plan-cta ${tone}${pending ? ' is-loading' : ''}`} disabled={Boolean(checkout?.pendingPlanId)} aria-busy={pending} onClick={() => checkout?.start(plan.id)}>
        {pending ? <><Loader2 size={14} className="spin" /> Opening checkout…</> : label}
      </button>
    );
  };
  return (
    <>
      {!signedIn && (
        <p className="plan-trial-note"><Sparkles size={14} /><span>Every new account starts with <b>7 days of Pro, free</b>. No card needed.</span></p>
      )}
      <div className="plan-grid">
        {plans.map((plan, index) => {
          const Icon = ICONS[index % ICONS.length]!;
          const free = price(plan) === 0;
          const current = currentPlanId === plan.id;
          const featured = plan.badge === 'Most popular';
          const shown = priceParts(plan, currency);
          const tone = featured ? 'is-primary' : 'is-outline';
          const verb = currentIndex >= 0 && index < currentIndex ? 'Switch to' : 'Upgrade to';
          let cta;
          if (current && !free && !billingHref) {
            cta = checkoutButton(plan, 'is-outline', <><RefreshCw size={14} /> Renew now</>);
          } else if (current) {
            cta = <span className="plan-cta is-disabled"><Check size={14} /> Your current plan</span>;
          } else if (free && currentPlanId === 'trial') {
            // The trial ends on its own; there is nothing to switch.
            cta = <span className="plan-cta is-disabled">Yours when the trial ends</span>;
          } else if (free) {
            cta = (
              <a className="plan-cta is-outline" href={storeUrl || (signedIn ? '/account/billing' : '/login')}>
                {signedIn ? 'Switch to Free' : 'Get started free'} <ArrowRight size={14} />
              </a>
            );
          } else if (!signedIn && plan.id === TRIAL_OF) {
            // Signing up starts the Pro trial on its own, so the way in is the sign-in page.
            cta = <a className={`plan-cta ${tone}`} href="/login?next=%2Fpricing">Try {plan.name} free for 7 days <ArrowRight size={14} /></a>;
          } else if (!signedIn) {
            cta = <a className={`plan-cta ${tone}`} href="/login?next=%2Fpricing">Sign in to get {plan.name} <ArrowRight size={14} /></a>;
          } else if (billingHref) {
            cta = <a className={`plan-cta ${tone}`} href={billingHref(plan.id)}>Choose {plan.name} <ArrowRight size={14} /></a>;
          } else if (change && price(plan) < currentPrice) {
            cta = change.url
              ? <a className={`plan-cta ${tone}`} href={change.url} target="_blank" rel="noreferrer">Switch in your subscription <ArrowRight size={14} /></a>
              : <span className={`plan-cta ${tone} is-disabled`} aria-disabled="true">Cancel first to switch</span>;
          } else {
            cta = checkoutButton(plan, tone, <>{verb} {plan.name} <ArrowRight size={14} /></>);
          }
          return (
            <article key={plan.id} className={`plan-card${featured ? ' is-featured' : ''}${current ? ' is-current' : ''}${chosenPlanId === plan.id && !current ? ' is-chosen' : ''}`}>
              {plan.badge && <span className="plan-ribbon">{featured && <Sparkles size={11} />} {plan.badge}</span>}
              <div className="plan-top">
                <span className="plan-icon"><Icon size={17} /></span>
                <h3>{plan.name}</h3>
              </div>
              <p className="plan-tagline">{plan.description}</p>
              <div className="plan-price">
                <span className="plan-currency">{shown.symbol}</span><strong>{free ? '0' : shown.amount}</strong>
                <span className="plan-period">{free ? 'forever' : isLocalPass ? '/ 30 days' : '/ month'}</span>
              </div>
              {cta}
              <ul className="plan-features">
                {features(plan).map((item, i) => <li key={i} className={item.off ? 'is-off' : undefined}>{item.off ? <Minus size={14} /> : <Check size={14} />}<span>{item.node}</span></li>)}
              </ul>
            </article>
          );
        })}
      </div>
      {checkout?.error && <p className="plan-error" role="alert">{checkout.error}</p>}
      {showRenewNote(showRenewFootnote, Boolean(change), isLocalPass)}
      <p className="plan-footnote">
        {isLocalPass ? (
          <>
            {CREDITS_NOTE} Monthly allowances run with your 30-day period; daily ones reset at midnight UTC.
            {fairUse ? <> On every plan, summaries, chat messages and AI note drafts together also have a fair-use ceiling of {fairUse.toLocaleString()} a day.</> : null}
            {' '}Prices are in Egyptian pounds (EGP). Pay with Visa, Mastercard, Meeza, or mobile wallets (Vodafone Cash, Orange Cash, Etisalat Cash, WE Pay). Plans last 30 days with no auto-renewal.
          </>
        ) : isEgp ? (
          <>
            {CREDITS_NOTE} Monthly allowances run with your billing period and reset when it renews; daily ones reset at midnight UTC.
            {fairUse ? <> On every plan, summaries, chat messages and AI note drafts together also have a fair-use ceiling of {fairUse.toLocaleString()} a day.</> : null}
            {' '}Pay with a Visa or Mastercard enabled for online payments, Apple Pay or Google Pay.
          </>
        ) : (
          <>
            {CREDITS_NOTE} Monthly allowances run with your billing period and reset when it renews; daily ones reset at midnight UTC.
            {fairUse ? <> On every plan, summaries, chat messages and AI note drafts together also have a fair-use ceiling of {fairUse.toLocaleString()} a day.</> : null}
            {' '}Prices are in US dollars (USD). Pay with Visa, Mastercard, Apple Pay or Google Pay.
          </>
        )}
      </p>
    </>
  );
}

function showRenewNote(show: boolean, hasAutoRenewChange: boolean, isEgp: boolean) {
  if (!show) return null;
  if (isEgp && !hasAutoRenewChange) {
    return (
      <p className="plan-footnote">
        Ran out early? Renew now or upgrade: a new 30-day period starts today with every allowance reset. Days left on the current period are not carried over.
      </p>
    );
  }
  return (
    <p className="plan-footnote">
      Ran out early? Renew now or upgrade: a new billing period starts today with every allowance reset, and your current
      subscription is cancelled automatically, so you are never charged twice. Days left on the current period are not carried over.
    </p>
  );
}

interface Row { key: string; label: string; hint?: string; cell: (plan: PlanCardData, currency: Currency) => ReactNode }

const yesNo = (on: boolean) => (on ? <Check size={15} className="cmp-yes" /> : <Minus size={14} className="cmp-none" />);

/**
 * The comparison rows are built from the first plan's own quota and feature lists, so adding a
 * metered feature to the catalog adds a row here with no frontend change.
 *
 * Each cell carries its own period ("3 / day", "60 / month"), because a plan may meter the
 * same feature over a different window than the plan beside it.
 */
function comparisonRows(plans: PlanCardData[], isLocalPass: boolean): Row[] {
  const first = plans[0];
  if (!first) return [];
  const quotaRows: Row[] = first.quotas.map((template) => ({
    key: `quota:${template.key}`,
    label: template.label,
    // Only the credit pool needs a hint: it is the one row that is not a plain count.
    hint: template.key === 'premium_credits' ? 'One use costs 1–20 credits, by model' : undefined,
    cell: (p) => {
      const row = quota(p, template.key);
      if (!row) return <Minus size={14} className="cmp-none" />;
      return row.included ? row.text : <Minus size={14} className="cmp-none" />;
    },
  }));
  const featureRows: Row[] = first.features.map((template) => ({
    key: `feature:${template.key}`,
    label: template.label,
    cell: (p) => yesNo(p.features.some((f) => f.key === template.key && f.included)),
  }));
  // Suffixed, because the quota rows above already use "Advanced models" for the allowance.
  const tierRows: Row[] = first.models.tiers.map((template) => ({
    key: `tier:${template.tier}`,
    label: `${template.label} to choose from`,
    cell: (p) => {
      const tier = p.models.tiers.find((t) => t.tier === template.tier);
      if (!tier?.count) return <Minus size={14} className="cmp-none" />;
      return <span title={tier.names.join(', ')}>{tier.count}</span>;
    },
  }));
  return [
    { key: 'price', label: 'Price', cell: (p, currency) => (price(p) === 0 ? 'Free' : `${priceText(p, currency)} ${isLocalPass ? '/ 30 days' : '/ month'}`) },
    ...quotaRows,
    ...tierRows,
    ...featureRows,
    { key: 'default-model', label: 'Default model', cell: (p) => p.default_model?.display_name ?? '—' },
  ];
}

export function PlanComparison() {
  const { plans, egpMode } = usePlans();
  const currency = useCurrency();
  if (!plans?.length) return null;
  const rows = comparisonRows(plans, currency === 'EGP' && egpMode === 'local_pass');
  return (
    <div className="comparison-wrap">
      <table className="comparison-table plan-compare">
        <thead>
          <tr>
            <th>Compare plans</th>
            {plans.map((plan) => <th key={plan.id} className={plan.badge === 'Most popular' ? 'is-featured' : ''}>{plan.name}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.label}{row.hint && <small>{row.hint}</small>}</th>
              {plans.map((plan) => <td key={plan.id} className={plan.badge === 'Most popular' ? 'is-featured' : ''}>{row.cell(plan, currency)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
