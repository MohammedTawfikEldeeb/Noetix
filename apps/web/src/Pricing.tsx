import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, Check, Crown, Loader2, Minus, Rocket, Sparkles, Zap } from 'lucide-react';
import { getApiBase } from './PreferencesPage';
import type { CheckoutState } from './checkout';
import { alternatePrice, priceParts, priceText, useCurrency, type Currency } from './currency';
import './pricing.css';

/** One entry of GET /plans. Everything on the page comes from here, so a catalog change needs no frontend edit. */
export interface PlanCardData {
  id: string;
  name: string;
  description: string | null;
  badge: string | null;
  price_usd_monthly: number | null;
  price_egp_monthly: number | null;
  monthly_credits: number;
  premium_credit_cap: number | null;
  limits: { highlights: number | null; notes: number | null };
  features: { export_obsidian: boolean; export_notion: boolean };
  estimates: { summaries: number | null; chat_messages: number | null; premium_summaries: number | null };
  default_model: { id: string; display_name: string } | null;
  models: { total: number; premium: number; providers: string[]; new_in_this_plan: string[]; premium_names: string[] };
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

const n = (value: number) => Math.round(value).toLocaleString('en-US');
const ICONS = [Sparkles, Zap, Rocket, Crown];
const price = (plan: PlanCardData) => (plan.price_usd_monthly ?? 0);
const names = (list: string[], max = 3) => (list.length > max ? `${list.slice(0, max).join(', ')} +${list.length - max} more` : list.join(', '));
const capLabel = (cap: number | null, noun: string) => (cap === null ? `Unlimited ${noun}` : `${n(cap)} saved ${noun}`);

interface FeatureItem { node: ReactNode; off?: boolean }

function features(plan: PlanCardData, previous: PlanCardData | undefined): FeatureItem[] {
  const { estimates, models } = plan;
  const items: FeatureItem[] = [
    { node: <><strong>{n(plan.monthly_credits)}</strong> AI credits every month</> },
  ];
  if (estimates.summaries) {
    items.push({ node: <>Up to <strong>~{n(estimates.summaries)}</strong> video summaries or <strong>~{n(estimates.chat_messages ?? 0)}</strong> chat replies</> });
  }
  items.push({ node: <><strong>{models.total}</strong> AI models from {models.providers.join(', ')}</> });
  if (models.new_in_this_plan.length) {
    items.push({ node: <>{previous ? 'Adds' : 'Includes'} {names(models.new_in_this_plan)}</> });
  }
  if (estimates.premium_summaries) {
    items.push({ node: <><strong>~{n(estimates.premium_summaries)}</strong> summaries on premium models</> });
  }
  items.push({ node: <strong>{capLabel(plan.limits.highlights, 'highlights')}</strong> });
  items.push({ node: <strong>{capLabel(plan.limits.notes, 'notes')}</strong> });
  items.push({ node: <>Markdown &amp; TXT export</> });
  items.push({ node: <>Obsidian export</>, off: !plan.features.export_obsidian });
  items.push({ node: <>Notion export</>, off: !plan.features.export_notion });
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
                {features(plan, plans[index - 1]).map((item, i) => <li key={i} className={item.off ? 'is-off' : undefined}>{item.off ? <Minus size={14} /> : <Check size={14} />}<span>{item.node}</span></li>)}
              </ul>
            </article>
          );
        })}
      </div>
      {checkout?.error && <p className="plan-error" role="alert">{checkout.error}</p>}
      <p className="plan-footnote">
        Estimates assume a long video (about 25,000 tokens of transcript) on each plan’s default model. Premium models use credits
        faster, so they have their own allowance. Cards are charged in US dollars; EGP amounts are estimates at today’s rate and your
        bank may convert slightly differently. Paying from Egypt? Use a Visa or Mastercard enabled for online payments, Apple Pay or Google Pay.
      </p>
    </>
  );
}

const rows: { label: string; hint?: string; cell: (plan: PlanCardData, currency: Currency) => ReactNode }[] = [
  { label: 'Price', cell: (p, currency) => (price(p) === 0 ? 'Free' : `${priceText(p, currency)} / month`) },
  { label: 'AI credits per month', cell: (p) => n(p.monthly_credits) },
  { label: 'Video summaries', hint: 'Standard models, up to', cell: (p) => (p.estimates.summaries ? `~${n(p.estimates.summaries)}` : '—') },
  { label: 'Chat replies', hint: 'Standard models, up to', cell: (p) => (p.estimates.chat_messages ? `~${n(p.estimates.chat_messages)}` : '—') },
  { label: 'AI models', cell: (p) => p.models.total },
  { label: 'Premium models', cell: (p) => (p.models.premium ? names(p.models.premium_names, 2) : <Minus size={14} className="cmp-none" />) },
  { label: 'Premium-model summaries', hint: 'Up to', cell: (p) => (p.estimates.premium_summaries ? `~${n(p.estimates.premium_summaries)}` : <Minus size={14} className="cmp-none" />) },
  { label: 'Saved highlights', cell: (p) => (p.limits.highlights === null ? 'Unlimited' : n(p.limits.highlights)) },
  { label: 'Saved notes', cell: (p) => (p.limits.notes === null ? 'Unlimited' : n(p.limits.notes)) },
  { label: 'Markdown & TXT export', cell: () => <Check size={15} className="cmp-yes" /> },
  { label: 'Obsidian export', cell: (p) => (p.features.export_obsidian ? <Check size={15} className="cmp-yes" /> : <Minus size={14} className="cmp-none" />) },
  { label: 'Notion export', cell: (p) => (p.features.export_notion ? <Check size={15} className="cmp-yes" /> : <Minus size={14} className="cmp-none" />) },
  { label: 'Default model', cell: (p) => p.default_model?.display_name ?? '—' },
];

export function PlanComparison() {
  const { plans } = usePlans();
  const [currency] = useCurrency();
  if (!plans?.length) return null;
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
            <tr key={row.label}>
              <th scope="row">{row.label}{row.hint && <small>{row.hint}</small>}</th>
              {plans.map((plan) => <td key={plan.id} className={plan.badge === 'Most popular' ? 'is-featured' : ''}>{row.cell(plan, currency)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
