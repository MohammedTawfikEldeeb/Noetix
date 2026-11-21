import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, Check, Crown, Lock, Minus, Rocket, Sparkles, Zap } from 'lucide-react';
import { getApiBase } from './PreferencesPage';
import './pricing.css';

/** One entry of GET /plans. Everything on the page comes from here, so a catalog change needs no frontend edit. */
export interface PlanCardData {
  id: string;
  name: string;
  description: string | null;
  badge: string | null;
  price_usd_monthly: number | null;
  monthly_credits: number;
  premium_credit_cap: number | null;
  limits: { highlights: number | null; notes: number | null };
  features: { export_obsidian: boolean; export_notion: boolean };
  estimates: { summaries: number | null; chat_messages: number | null; premium_summaries: number | null };
  default_model: { id: string; display_name: string } | null;
  models: { total: number; premium: number; providers: string[]; new_in_this_plan: string[]; premium_names: string[] };
}

export function usePlans(): { plans: PlanCardData[] | null; failed: boolean } {
  const [state, setState] = useState<{ plans: PlanCardData[] | null; failed: boolean }>({ plans: null, failed: false });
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
  return state;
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

/**
 * The four plan cards. Paid checkout does not exist yet, so paid plans say so instead of
 * linking to a payment that cannot happen.
 */
export function PlanGrid({ currentPlanId, signedIn, storeUrl }: { currentPlanId?: string | null; signedIn: boolean; storeUrl?: string }) {
  const { plans, failed } = usePlans();
  if (failed) return <p className="plan-error" role="alert">We couldn’t load the plans just now. Please refresh in a moment.</p>;
  if (!plans) return <PlanSkeleton />;
  return (
    <>
      <div className="plan-grid">
        {plans.map((plan, index) => {
          const Icon = ICONS[index % ICONS.length]!;
          const free = price(plan) === 0;
          const current = currentPlanId === plan.id;
          const featured = plan.badge === 'Most popular';
          return (
            <article key={plan.id} className={`plan-card${featured ? ' is-featured' : ''}${current ? ' is-current' : ''}`}>
              {plan.badge && <span className="plan-ribbon">{featured && <Sparkles size={11} />} {plan.badge}</span>}
              <div className="plan-top">
                <span className="plan-icon"><Icon size={17} /></span>
                <h3>{plan.name}</h3>
              </div>
              <p className="plan-tagline">{plan.description}</p>
              <div className="plan-price">
                <span className="plan-currency">$</span><strong>{free ? '0' : price(plan)}</strong>
                <span className="plan-period">{free ? 'forever' : '/ month'}</span>
              </div>
              {current ? (
                <span className="plan-cta is-disabled"><Check size={14} /> Your current plan</span>
              ) : free ? (
                <a className="plan-cta is-outline" href={storeUrl || (signedIn ? '/account/billing' : '/login')}>
                  {signedIn ? 'Switch to Free' : 'Get started free'} <ArrowRight size={14} />
                </a>
              ) : (
                <span className={`plan-cta ${featured ? 'is-primary' : 'is-outline'} is-disabled`} aria-disabled="true">
                  <Lock size={13} /> Checkout coming soon
                </span>
              )}
              <ul className="plan-features">
                {features(plan, plans[index - 1]).map((item, i) => <li key={i} className={item.off ? 'is-off' : undefined}>{item.off ? <Minus size={14} /> : <Check size={14} />}<span>{item.node}</span></li>)}
              </ul>
            </article>
          );
        })}
      </div>
      <p className="plan-footnote">
        Estimates assume a long video (about 25,000 tokens of transcript) on each plan’s default model. Premium models use credits
        faster, so they have their own allowance. Prices are in US dollars.
      </p>
    </>
  );
}

const rows: { label: string; hint?: string; cell: (plan: PlanCardData) => ReactNode }[] = [
  { label: 'Price', cell: (p) => (price(p) === 0 ? 'Free' : `$${price(p)} / month`) },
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
              {plans.map((plan) => <td key={plan.id} className={plan.badge === 'Most popular' ? 'is-featured' : ''}>{row.cell(plan)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
