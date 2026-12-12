import { planText } from '../lib/plan-text';
import { formatDate, formatNumber, t } from '../i18n';
import { useEffect, useState } from 'react';
import { forgetPlan } from '../components/Sidebar';
import { CreditPacks, creditsText } from '../components/Credits';
import { IconBolt, IconCheck, IconGift } from '../components/icons';
import { ErrorNote, Skeleton } from '../components/ui';
import { getBillingMe, getPricing, startCheckout, type BillingMe, type CreditPricing, type PlanCard } from '../lib/api';
import { useAuth } from '../lib/auth';
import { forgetCatalog, useCredits } from '../lib/credits';
import { useRouter } from '../lib/router';

/** The actions on the pricing page, in the order people use them (keys from credits.py). */
const ACTIONS: { key: string; label: string; plural: string }[] = [
  { key: 'summary', label: t('Summary'), plural: t('summaries') },
  { key: 'chat', label: t('Chat message'), plural: t('chat messages') },
  { key: 'quiz', label: t('Quiz'), plural: t('quizzes') },
  { key: 'flashcards', label: t('Flashcard set'), plural: t('flashcard sets') },
  { key: 'slides', label: t('Slide deck'), plural: t('slide decks') },
  { key: 'whiteboard', label: t('Whiteboard lesson'), plural: t('whiteboard lessons') },
  { key: 'note_draft', label: t('Note draft'), plural: t('note drafts') },
];
/** "What N credits buy" lists these, each as if every credit went on it. */
const CAN_DO = ['summary', 'quiz', 'slides'];

/** What a card lists: N of each action, the best model it reaches, and only the features that
 * some plans lack (one every plan has says nothing about the plan). */
function cardLines(plan: PlanCard, all: PlanCard[], actions: Record<string, number>): string[] {
  const n = plan.credits_monthly ?? 0;
  const per = (key: string) => Math.floor(n / Math.max(1, actions[key] ?? 1));
  const lines = [
    t('About {n} summaries or chat messages', { n: formatNumber(per('summary')) }),
    t('About {n} quizzes or flashcard sets', { n: formatNumber(per('quiz')) }),
    t('About {n} slide decks', { n: formatNumber(per('slides')) }),
  ];
  const best = [...plan.credit_costs].sort((a, b) => b.credits - a.credits)[0];
  if (best) lines.push(t('Or about {n} summaries with {model}', { n: formatNumber(Math.floor(n / ((actions.summary ?? 1) * best.credits))), model: best.model }));
  if (plan.credit_costs.length) lines.push(t('{n} advanced models', { n: plan.credit_costs.length }));
  const storage = plan.quotas.find((q) => q.key === 'pdf_cloud_storage_mb');
  if (storage?.included && storage.limit) lines.push(t('{size} of PDFs synced to every device', { size: storage.limit >= 1000 ? `${formatNumber(storage.limit / 1000)} GB` : `${formatNumber(storage.limit)} MB` }));
  for (const f of plan.features) {
    if (f.included && !all.every((p) => p.features.find((x) => x.key === f.key)?.included)) lines.push(planText(f.label));
  }
  return lines;
}

export function PricingPage() {
  const { session } = useAuth();
  const { navigate } = useRouter();
  const credits = useCredits();
  const [plans, setPlans] = useState<PlanCard[]>([]);
  const [pricing, setPricing] = useState<CreditPricing | null>(null);
  const [me, setMe] = useState<BillingMe | null>(null);
  const [selected, setSelected] = useState('pro');
  const [error, setError] = useState<unknown>(null);
  const [going, setGoing] = useState('');

  useEffect(() => {
    getPricing().then((p) => { setPlans(p.plans); setPricing(p.credits); setError(null); }).catch(setError);
  }, []);
  useEffect(() => {
    if (!session) return;
    getBillingMe().then((m) => { setMe(m); if (m.plan.id !== 'free') setSelected(m.plan.id); }).catch(() => undefined);
  }, [session]);
  useEffect(() => {
    if (window.location.hash === '#credits' && plans.length) document.getElementById('credits')?.scrollIntoView({ block: 'start' });
  }, [plans.length]);

  const choose = async (plan: PlanCard) => {
    if (!session) { navigate(`/login?next=${encodeURIComponent('/pricing')}`); return; }
    setGoing(plan.id);
    setError(null);
    try {
      const url = await startCheckout(plan.id);
      forgetPlan();
      forgetCatalog();
      window.location.assign(url);
    } catch (cause) {
      setError(cause);
      setGoing('');
    }
  };

  const actions = pricing?.actions ?? {};
  const current = me?.plan.id ?? null;
  const sel = plans.find((p) => p.id === selected) ?? plans[0];
  const refill = credits?.plan.resets_at ? formatDate(credits.plan.resets_at, { month: 'short', day: 'numeric' }) : '';
  const canDo = (n: number) => CAN_DO.filter((k) => actions[k]).map((k) => {
    const a = ACTIONS.find((x) => x.key === k)!;
    return `${formatNumber(Math.floor(n / actions[k]!))} ${a.plural}`;
  });

  return (
    <main className="main glow-tr-bl">
      <div className="page">
        <div className="row" style={{ alignItems: 'flex-end', gap: 28 }}>
          <div className="grow" style={{ flex: '1 1 420px', gap: 12 }}>
            <h1 className="page-title">{t('One balance for everything you study')}<span className="dot">.</span></h1>
            <p className="page-lede">{t('Every AI action uses credits, and you see the price on the button before you click. Plans refill each month; prices in US dollars; cancel any time.')}</p>
          </div>
          {session && credits && (
            <div className="balance">
              <small>{t('Your plan')}{me ? ` · ${planText(me.plan.name)}` : ''}{refill ? ` · ${t('refills {date}', { date: refill })}` : ''}</small>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                <b style={{ fontFamily: 'var(--display)', fontSize: 30, letterSpacing: '-0.03em' }}>{formatNumber(credits.balance)}</b>
                <small>{t('credits left')}</small>
              </div>
              {credits.plan.limit ? <div className="meter"><span style={{ width: `${Math.min(100, ((credits.plan.remaining ?? 0) / credits.plan.limit) * 100)}%` }} /></div> : null}
              {credits.welcome && <small style={{ color: '#ffd27a', display: 'flex', gap: 6, alignItems: 'center' }}><IconGift size={13} />{t('{n} free welcome credits', { n: formatNumber(credits.welcome.remaining) })}</small>}
            </div>
          )}
        </div>

        {pricing && pricing.welcome > 0 && !session && (
          <div className="alert info" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><IconGift size={16} />{t('Sign up and get {n} free credits to try everything, valid for {days} days.', { n: pricing.welcome, days: pricing.welcome_days })}</div>
        )}

        <ErrorNote error={error} />
        {plans.length === 0 && !error && <Skeleton shape="cards" count={4} label={t('Loading the plans…')} />}

        <div className="plan-grid">
          {plans.map((p) => {
            const on = p.id === sel?.id;
            const isCurrent = current === p.id;
            const monthly = p.credits_monthly ?? 0;
            return (
              <div key={p.id} className={`plan${on ? ' on' : ''}`} role="button" tabIndex={0} aria-pressed={on} onClick={() => setSelected(p.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(p.id); } }}>
                {p.badge && <span className="badge">{planText(p.badge)}</span>}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <b style={{ fontSize: 17 }}>{planText(p.name)}</b>
                  {isCurrent && <span className="chip sm" style={{ pointerEvents: 'none' }}>{t("Current")}</span>}
                </div>
                <div><span className="price">${(p.price_usd_monthly ?? 0).toLocaleString()}</span> <span className="muted">{t("/ month")}</span></div>
                <div className="credits">
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><IconBolt size={16} /><b style={{ fontSize: 18 }}>{formatNumber(monthly)}</b> <span className="muted">{t('credits a month')}</span></span>
                </div>
                <ul>
                  {cardLines(p, plans, actions).map((line) => <li key={line}><IconCheck size={16} />{line}</li>)}
                </ul>
                <button
                  className={`btn block ${on ? 'primary' : ''}`}
                  style={{ marginTop: 'auto' }}
                  disabled={isCurrent || p.id === 'free' || going === p.id}
                  onClick={(e) => { e.stopPropagation(); void choose(p); }}
                >
                  {going === p.id ? <span className="spinner" /> : null}
                  {isCurrent ? t('Your plan') : p.id === 'free' ? (session ? t('Free forever') : t('Start free')) : t('Choose {plan}', { plan: p.name })}
                </button>
              </div>
            );
          })}
        </div>

        <section className="card" style={{ padding: 26, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div>
            <h2 style={{ margin: 0, fontFamily: 'var(--display)', fontSize: 24, letterSpacing: '-0.02em' }}>{t('What each action costs')}</h2>
            <p style={{ margin: '6px 0 0', color: 'var(--muted-2)' }}>{t('These prices are for the standard models. An advanced model multiplies them (shown as 2×, 40× … next to it), and a very long source counts once for every 30,000 words or so.')}</p>
          </div>
          <div className="action-prices">
            {ACTIONS.filter((a) => actions[a.key]).map((a) => (
              <div key={a.key} className="action-price"><b><IconBolt size={16} />{formatNumber(actions[a.key]!)}</b><small>{a.label}</small></div>
            ))}
          </div>
          {sel && sel.credit_costs.length > 0 && (
            <div>
              <b>{t('Advanced models on {plan}', { plan: planText(sel.name) })}</b>
              <div className="chips" style={{ marginTop: 10 }}>
                {sel.credit_costs.map((c) => <span key={c.model} className="chip sm" style={{ pointerEvents: 'none' }}>{c.model} · {c.credits}×</span>)}
              </div>
            </div>
          )}
        </section>

        <section id="credits" style={{ display: 'flex', flexDirection: 'column', gap: 14, scrollMarginTop: 20 }}>
          <div>
            <h2 style={{ margin: 0, fontFamily: 'var(--display)', fontSize: 24, letterSpacing: '-0.02em' }}>{t('Need more? Buy credits')}</h2>
            <p style={{ margin: '6px 0 0', color: 'var(--muted-2)' }}>{t('For any plan, Free included. Bought credits never expire and are used after your monthly credits.')}</p>
          </div>
          {pricing && <CreditPacks packs={pricing.packs} signedIn={Boolean(session)} onSignIn={() => navigate(`/login?next=${encodeURIComponent('/pricing#credits')}`)} />}
          {pricing && <p style={{ margin: 0, fontSize: 13, color: 'var(--muted-2)' }}>{pricing.packs.map((p) => `${creditsText(p.credits)}: ${canDo(p.credits)[0] ?? ''}`).join(' · ')}</p>}
        </section>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--muted-2)' }}>{t("Prices in US dollars. Plans renew monthly and you can cancel any time from Preferences.")}</p>
      </div>
    </main>
  );
}
