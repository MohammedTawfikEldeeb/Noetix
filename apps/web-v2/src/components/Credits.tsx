import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatDate, formatNumber, t } from '../i18n';
import { ApiError } from '../lib/api';
import { buyCredits, creditHistory, useActionCost, useCredits, useWelcomeOffer, type CreditAction, type CreditEvent, type CreditPack } from '../lib/credits';
import { Link } from '../lib/router';
import { IconBolt, IconGift, IconStar, IconX } from './icons';
import { ErrorNote, Skeleton } from './ui';

export const creditsText = (n: number) => (n === 1 ? t('1 credit') : t('{n} credits', { n: formatNumber(n) }));

/** The price of the next action, inside its button: "⚡ 2". Red when the balance cannot cover it. */
export function CostTag({ action, chars }: { action: CreditAction; chars?: number }) {
  const { cost, approx, enough } = useActionCost(action, chars);
  const label = approx ? t('About {n} credits', { n: formatNumber(cost) }) : creditsText(cost);
  return (
    <span className={`cost-tag${enough ? '' : ' short'}`} title={enough ? t('Uses {credits}', { credits: label }) : t('Not enough credits')} aria-label={label}>
      <IconBolt size={12} />{approx ? '~' : ''}{formatNumber(cost)}
    </span>
  );
}

/** One line under an action that explains its price and what is left. */
export function CostNote({ action, chars }: { action: CreditAction; chars?: number }) {
  const { cost, approx, enough, balance } = useActionCost(action, chars);
  const price = approx ? t('About {n} credits', { n: formatNumber(cost) }) : creditsText(cost);
  return (
    <p className={`cost-note${enough ? '' : ' short'}`}>
      <IconBolt size={13} />
      {balance === null ? t('Uses {credits}', { credits: price }) : t('Uses {credits} · you have {left}', { credits: price, left: formatNumber(balance) })}
      {!enough && <> · <Link to="/pricing#credits">{t('Get more credits')}</Link></>}
    </p>
  );
}

/** The balance in the sidebar: total, this month's plan credits, and the welcome gift. */
export function CreditMeter({ collapsed, planId }: { collapsed: boolean; planId?: string }) {
  const credits = useCredits();
  if (!credits) return null;
  const { plan, welcome } = credits;
  const share = plan.limit ? Math.min(100, ((plan.remaining ?? 0) / Math.max(1, plan.limit)) * 100) : 100;
  // Ultimate has no plan above it: only packs are left to buy.
  const canUpgrade = planId !== 'ultimate';
  if (collapsed) {
    return (
      <>
        <Link to="/preferences#plan" className="credit-mini" title={t('{credits} left', { credits: creditsText(credits.balance) })}>
          <IconBolt size={15} /><span>{credits.balance > 999 ? `${Math.floor(credits.balance / 1000)}k` : credits.balance}</span>
        </Link>
        {canUpgrade && <Link to="/pricing" className="upgrade-mini" title={t('Upgrade')} aria-label={t('Upgrade')}><IconStar size={16} /></Link>}
      </>
    );
  }
  // Low: under a tenth of the month's credits (or under 20 with no monthly plan). Only then the row asks to buy.
  const low = credits.balance < Math.max(20, (plan.limit ?? 0) * 0.1);
  return (
    <div className={`credit-meter slim${low ? ' low' : ''}`}>
      <div className="cm-row">
        <Link to="/preferences#credits" className="cm-top" title={plan.limit !== null ? t('{left} of {limit} this month', { left: formatNumber(plan.remaining ?? 0), limit: formatNumber(plan.limit) }) : undefined}>
          <IconBolt size={14} />
          <b>{formatNumber(credits.balance)}</b> <small>{low ? t('credits left') : t('credits')}</small>
        </Link>
        {low
          ? <Link to="/pricing#credits" className="cm-buy">{t('Buy')}</Link>
          : plan.resets_at && <small className="cm-sub">{t('refills {date}', { date: formatDate(plan.resets_at, { month: 'short', day: 'numeric' }) })}</small>}
      </div>
      {plan.limit !== null && <div className="meter" aria-hidden="true"><span style={{ width: `${share}%` }} /></div>}
      {welcome && (
        <span className="cm-gift"><IconGift size={13} />{t('{n} free welcome credits', { n: formatNumber(welcome.remaining) })}{welcome.expires_at ? ` · ${t('until {date}', { date: formatDate(welcome.expires_at, { month: 'short', day: 'numeric' }) })}` : ''}</span>
      )}
    </div>
  );
}

/** "Sign up and get 100 free credits", for visitors who are not signed in. */
export function WelcomeOffer({ to, variant = 'pill' }: { to?: string; variant?: 'pill' | 'box' }) {
  const offer = useWelcomeOffer();
  if (!offer) return null;
  const text = t('Sign up free and get {n} credits', { n: formatNumber(offer.credits) });
  const sub = t('Enough for about {n} summaries or {decks} slide decks. No card needed.', { n: formatNumber(offer.credits), decks: formatNumber(Math.floor(offer.credits / 3)) });
  if (variant === 'box') {
    return <div className="welcome-box"><span className="wb-icon"><IconGift size={18} /></span><span><b>{t('New here? You get {n} free credits', { n: formatNumber(offer.credits) })}</b><small>{sub} {t('Valid for {days} days.', { days: offer.days })}</small></span></div>;
  }
  const body = <><IconGift size={15} /><b>{text}</b><span className="wo-sub">{t('No card needed')}</span></>;
  return to ? <Link to={to} className="welcome-pill">{body}</Link> : <span className="welcome-pill">{body}</span>;
}

const SEEN_KEY = 'noetix.v2.welcome-seen';
/** Once, right after the first sign-in: the gift has arrived and what it buys. */
export function WelcomeGift() {
  const credits = useCredits();
  const [seen, setSeen] = useState(() => localStorage.getItem(SEEN_KEY) === '1');
  const welcome = credits?.welcome;
  if (seen || !welcome) return null;
  const close = () => { localStorage.setItem(SEEN_KEY, '1'); setSeen(true); };
  // On the page body: inside the sidebar (its backdrop blur) a fixed card would be clipped to the sidebar.
  return createPortal(
    <div className="welcome-gift" role="dialog" aria-label={t('Your free credits')}>
      <button type="button" className="icon-btn sm wg-close" onClick={close} aria-label={t('Close')}><IconX size={14} /></button>
      <span className="wb-icon"><IconGift size={20} /></span>
      <b>{t('{n} free credits are yours', { n: formatNumber(welcome.remaining) })}</b>
      <small>{t('Use them on summaries, chat, quizzes, flashcards and slides. You see the price on each button before you click.')}{welcome.expires_at ? ` ${t('They last until {date}.', { date: formatDate(welcome.expires_at, { month: 'long', day: 'numeric' }) })}` : ''}</small>
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn primary sm" onClick={close}>{t('Start studying')}</button>
        <Link to="/pricing" className="btn sm" onClick={close}>{t('See plans')}</Link>
      </div>
    </div>,
    document.body,
  );
}

const PACK_NOTE: Record<string, string> = { credits_1000: t('Popular'), credits_2500: t('Best value') };

/** The packs on sale; buying opens Whop's checkout. Bought credits never expire. */
export function CreditPacks({ packs, signedIn, onSignIn }: { packs: CreditPack[]; signedIn: boolean; onSignIn: () => void }) {
  const [going, setGoing] = useState('');
  const [error, setError] = useState<unknown>(null);
  const buy = async (pack: CreditPack) => {
    if (!signedIn) { onSignIn(); return; }
    setGoing(pack.id);
    setError(null);
    try {
      window.location.assign(await buyCredits(pack.id));
    } catch (cause) {
      setError(cause);
      setGoing('');
    }
  };
  return (
    <>
      <ErrorNote error={error} />
      <div className="grid-auto">
        {packs.map((p) => (
          <button key={p.id} type="button" className="pack buy" onClick={() => void buy(p)} disabled={going !== ''}>
            <span className="pack-icon"><IconBolt size={18} /></span>
            <span style={{ flex: 1 }}>
              <b>{creditsText(p.credits)}</b>
              <small>{PACK_NOTE[p.id] ? `${PACK_NOTE[p.id]} · ` : ''}{t('${price} per 100', { price: ((p.price_usd / p.credits) * 100).toFixed(2) })}</small>
            </span>
            {going === p.id ? <span className="spinner" /> : <b className="pack-price">${p.price_usd}</b>}
          </button>
        ))}
      </div>
    </>
  );
}

const ROUTE_LABEL: Record<string, string> = {
  video_summary: t('Video summary'), pdf_summary: t('PDF summary'), webpage_summary: t('Page summary'),
  chat: t('Chat message'), pdf_chat: t('Chat message'), note_draft: t('Note draft'),
  quiz: t('Quiz'), flashcards: t('Flashcards'), slide_deck: t('Slides'), whiteboard: t('Whiteboard lesson'), pdf_ocr: t('Scanned page'),
};
const KIND_LABEL: Record<string, string> = { welcome: t('Welcome credits'), purchase: t('Credits bought'), gift: t('Gift from Noetix'), refund: t('Refunded purchase') };

/** What the credits went on, newest first. */
export function CreditHistory() {
  const [items, setItems] = useState<CreditEvent[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const load = (before?: string) => creditHistory(before)
    .then((page) => { setItems((old) => [...(before ? old ?? [] : []), ...page.items]); setMore(page.hasMore); })
    .catch(setError);
  useEffect(() => { void load(); }, []);
  if (error) return <ErrorNote error={error instanceof ApiError ? error : t('Could not load your credit history')} />;
  if (!items) return <Skeleton shape="rows" count={3} />;
  if (items.length === 0) return <p className="muted" style={{ margin: 0 }}>{t('Nothing spent yet.')}</p>;
  return (
    <div className="credit-history">
      {items.map((e) => (
        <div key={e.id} className="ch-row">
          <span className="ch-what">
            <b>{e.kind === 'spend' ? ROUTE_LABEL[e.route ?? ''] ?? t('AI action') : KIND_LABEL[e.kind] ?? e.kind}</b>
            <small>{formatDate(e.created_at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{e.model ? ` · ${e.model}` : ''}</small>
          </span>
          <b className={`ch-amount${e.amount > 0 ? ' plus' : ''}`}>{e.amount > 0 ? '+' : ''}{formatNumber(e.amount)}</b>
        </div>
      ))}
      {more && <button type="button" className="btn sm" onClick={() => void load(items[items.length - 1]!.created_at)}>{t('Show more')}</button>}
    </div>
  );
}
