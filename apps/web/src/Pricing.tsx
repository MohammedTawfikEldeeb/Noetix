import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, Check, Crown, Loader2, Minus, Rocket, Sparkles, Zap } from 'lucide-react';
import { getApiBase } from './PreferencesPage';
import type { CheckoutState } from './checkout';
import { alternatePrice, priceParts, priceText, useCurrency, type Currency } from './currency';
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

type PlansState = { plans: PlanCardData[] | null; failed: boolean };
const PlansCtx = createContext<PlansState>({ plans: null, failed: false });

export function PlansProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<PlansState>({ plans: null, failed: false });
  useEffect(() => {
    let active = true;
    fetch(`${getApiBase()}/plans`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((body: { plans?: PlanCardData[] }) => {
        if (active) setState({ plans: Array.isArray(body.plans) ? body.plans : [], failed: !Array.isArray(body.plans) });
      })
      .catch(() => { if (active) setState({ plans: null, failed: true }); });
    return () => { active = false; };
  }, []);
  return <PlansCtx.Provider value={state}>{children}</PlansCtx.Provider>;
}

export function usePlans(): PlansState {
  return useContext(PlansCtx);
}

const ICONS = [Sparkles, Zap, Rocket, Crown];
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

function CurrencyToggle({ plans }: { plans: PlanCardData[] }) {
  const [currency, setCurrency] = useCurrency();
  if (!plans.some((plan) => plan.price_egp_monthly != null)) return null;
  return (
    <div className="currency-toggle" role="group" aria-label="Show prices in">
      {(['USD', 'EGP'] as const).map((code) => (
        <button key={code} type="button" aria-pressed={currency === code} className={currency === code ? 'is-active' : undefined} onClick={() => setCurrency(code)}>
          {code === 'USD' ? '$ USD' : 'EGP'}
        </button>
      ))}
    </div>
  );
}

export interface PlanChange { url: string | null }

/**
 * The plan cards. Paid plans start a hosted checkout (Whop: cards, Apple Pay, Google Pay).
 * `change` is set for someone already on a renewing paid plan: switching then goes through
 * their subscription page, because a second checkout would bill them twice.
 */
export function PlanGrid({ currentPlanId, signedIn, storeUrl, checkout, change, billingHref, chosenPlanId }: {
  currentPlanId?: string | null; signedIn: boolean; storeUrl?: string; checkout?: CheckoutState; change?: PlanChange;
  /** When set, a signed-in paid plan links here instead of starting a checkout (the public pricing page). */
  billingHref?: (planId: string) => string;
  chosenPlanId?: string | null;
}) {
  const { plans, failed } = usePlans();
  const [currency] = useCurrency();
  if (failed) return <p className="plan-error" role="alert">We couldn’t load the plans just now. Please refresh in a moment.</p>;
  if (!plans) return <PlanSkeleton />;
  const currentIndex = plans.findIndex((plan) => plan.id === currentPlanId);
  return (
    <>
      <CurrencyToggle plans={plans} />
      <div className="plan-grid">
        {plans.map((plan, index) => {
          const Icon = ICONS[index % ICONS.length]!;
          const free = price(plan) === 0;
          const current = currentPlanId === plan.id;
          const featured = plan.badge === 'Most popular';
          const shown = priceParts(plan, currency);
          const alternate = free ? null : alternatePrice(plan, shown.code);
          const pending = checkout?.pendingPlanId === plan.id;
          const tone = featured ? 'is-primary' : 'is-outline';
          const verb = currentIndex >= 0 && index < currentIndex ? 'Switch to' : 'Upgrade to';
          let cta;
          if (current) {
            cta = <span className="plan-cta is-disabled"><Check size={14} /> Your current plan</span>;
          } else if (free) {
            cta = (
              <a className="plan-cta is-outline" href={storeUrl || (signedIn ? '/account/billing' : '/login')}>
                {signedIn ? 'Switch to Free' : 'Get started free'} <ArrowRight size={14} />
              </a>
            );
          } else if (!signedIn) {
            cta = <a className={`plan-cta ${tone}`} href="/login?next=%2Fpricing">Sign in to get {plan.name} <ArrowRight size={14} /></a>;
          } else if (billingHref) {
            cta = <a className={`plan-cta ${tone}`} href={billingHref(plan.id)}>Choose {plan.name} <ArrowRight size={14} /></a>;
          } else if (change) {
            cta = change.url
              ? <a className={`plan-cta ${tone}`} href={change.url} target="_blank" rel="noreferrer">Change plan <ArrowRight size={14} /></a>
              : <span className={`plan-cta ${tone} is-disabled`} aria-disabled="true">Change in your subscription</span>;
          } else {
            cta = (
              <button type="button" className={`plan-cta ${tone}${pending ? ' is-loading' : ''}`} disabled={Boolean(checkout?.pendingPlanId)} aria-busy={pending} onClick={() => checkout?.start(plan.id)}>
                {pending ? <><Loader2 size={14} className="spin" /> Opening checkout…</> : <>{verb} {plan.name} <ArrowRight size={14} /></>}
              </button>
            );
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
                <span className="plan-period">{free ? 'forever' : '/ month'}</span>
              </div>
              <p className="plan-alt">{alternate ?? ' '}</p>
              {cta}
              <ul className="plan-features">
                {features(plan).map((item, i) => <li key={i} className={item.off ? 'is-off' : undefined}>{item.off ? <Minus size={14} /> : <Check size={14} />}<span>{item.node}</span></li>)}
              </ul>
            </article>
          );
        })}
      </div>
      {checkout?.error && <p className="plan-error" role="alert">{checkout.error}</p>}
      <p className="plan-footnote">
        Every limit counts the thing itself, not credits. Monthly allowances run with your billing period and reset when it renews;
        daily ones reset at midnight UTC. Unlimited means unlimited for normal use, with a fair-use ceiling of 150 AI actions a day.
        Cards are charged in US dollars; EGP amounts are estimates at today’s rate and your bank may convert slightly differently.
        Paying from Egypt? Use a Visa or Mastercard enabled for online payments, Apple Pay or Google Pay.
      </p>
    </>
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
function comparisonRows(plans: PlanCardData[]): Row[] {
  const first = plans[0];
  if (!first) return [];
  const quotaRows: Row[] = first.quotas.map((template) => ({
    key: `quota:${template.key}`,
    label: template.label,
    // Only a row about a model tier needs a hint, and it is the same on every plan that has it.
    hint: template.key === 'advanced_actions' || template.key === 'deep_actions' ? 'Each use, any action' : undefined,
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
    { key: 'price', label: 'Price', cell: (p, currency) => (price(p) === 0 ? 'Free' : `${priceText(p, currency)} / month`) },
    ...quotaRows,
    ...tierRows,
    ...featureRows,
    { key: 'default-model', label: 'Default model', cell: (p) => p.default_model?.display_name ?? '—' },
  ];
}

export function PlanComparison() {
  const { plans } = usePlans();
  const [currency] = useCurrency();
  if (!plans?.length) return null;
  const rows = comparisonRows(plans);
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
