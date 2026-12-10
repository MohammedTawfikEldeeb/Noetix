import { useEffect, useState } from 'react';
import { ApiError } from '../../../shared/api/api';
import { formatDate, formatNumber, t } from '../../../shared/i18n';
import { getKv, setKv } from '../../../shared/storage/sync-kv';
import { IconBolt, IconGift, IconStar, IconX } from '../../../shared/ui/icons';
import { ErrorNote, Skeleton } from '../../../shared/ui/ui';
import { openExternalUrl, openWebPath } from '../../../shared/utils/web-links';
import {
  buyCredits,
  creditHistory,
  refreshCredits,
  useActionCost,
  useCredits,
  useWelcomeOffer,
  type CreditAction,
  type CreditEvent,
  type CreditPack,
} from '../services/credits.store';

export const creditsText = (n: number) => (n === 1 ? t('1 credit') : t('{n} credits', { n: formatNumber(n) }));

/** The price of the next action, inside its button: "⚡ 2". Red when the balance cannot cover it. */
export function CostTag({ action, chars }: { action: CreditAction; chars?: number }) {
  const { cost, approx, enough } = useActionCost(action, chars);
  const label = approx ? t('About {n} credits', { n: formatNumber(cost) }) : creditsText(cost);
  return (
    <span
      className={`cost-tag${enough ? '' : ' short'}`}
      title={enough ? t('Uses {credits}', { credits: label }) : t('Not enough credits')}
      aria-label={label}
    >
      <IconBolt size={12} />
      {approx ? '~' : ''}
      {formatNumber(cost)}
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
      {balance === null
        ? t('Uses {credits}', { credits: price })
        : t('Uses {credits} · you have {left}', { credits: price, left: formatNumber(balance) })}
      {!enough && (
        <>
          {' · '}
          <button type="button" className="btn-inline-link" onClick={() => openWebPath('/pricing#credits')}>
            {t('Get more credits')}
          </button>
        </>
      )}
    </p>
  );
}

/** Compact or expanded balance meter: used in the sidepanel footer or PDF reader sidebar. */
export function CreditMeter({
  collapsed = false,
  planId,
  onOpenAccount,
}: {
  collapsed?: boolean;
  planId?: string;
  onOpenAccount?: () => void;
}) {
  const credits = useCredits();
  if (!credits) return null;
  const { plan, welcome } = credits;
  const share = plan.limit ? Math.min(100, ((plan.remaining ?? 0) / Math.max(1, plan.limit)) * 100) : 100;
  const canUpgrade = planId !== 'ultimate';

  if (collapsed) {
    return (
      <div className="ext-credit-bar">
        <button
          type="button"
          className="ext-credit-pill"
          title={t('{credits} left', { credits: creditsText(credits.balance) })}
          onClick={() => (onOpenAccount ? onOpenAccount() : openWebPath('/preferences#credits'))}
        >
          <IconBolt size={13} />
          <span>{formatNumber(credits.balance)}</span>
          <small style={{ fontWeight: 400, color: 'var(--muted)' }}>{t('credits left')}</small>
        </button>
        <div className="ext-credit-actions">
          {canUpgrade && (
            <button type="button" className="btn sm" onClick={() => openWebPath('/pricing')}>
              <IconStar size={13} />
              {t('Upgrade')}
            </button>
          )}
          <button type="button" className="btn sm primary" onClick={() => openWebPath('/pricing#credits')}>
            {t('Buy credits')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="credit-meter">
      <button
        type="button"
        className="cm-top"
        style={{ border: 0, background: 'transparent', textAlign: 'start', width: '100%' }}
        onClick={() => (onOpenAccount ? onOpenAccount() : openWebPath('/preferences#plan'))}
      >
        <span className="cm-icon">
          <IconBolt size={15} />
        </span>
        <span className="cm-num">
          <b>{formatNumber(credits.balance)}</b> <small>{t('credits left')}</small>
        </span>
      </button>
      {plan.limit !== null && (
        <>
          <div className="meter" aria-hidden="true">
            <span style={{ width: `${share}%` }} />
          </div>
          <small className="cm-sub">
            {t('{left} of {limit} this month', { left: formatNumber(plan.remaining ?? 0), limit: formatNumber(plan.limit) })}
            {plan.resets_at ? ` · ${t('refills {date}', { date: formatDate(plan.resets_at, { month: 'short', day: 'numeric' }) })}` : ''}
          </small>
        </>
      )}
      {welcome && (
        <span className="cm-gift">
          <IconGift size={13} />
          {t('{n} free welcome credits', { n: formatNumber(welcome.remaining) })}
          {welcome.expires_at
            ? ` · ${t('until {date}', { date: formatDate(welcome.expires_at, { month: 'short', day: 'numeric' }) })}`
            : ''}
        </span>
      )}
      <div className="cm-actions">
        {canUpgrade && (
          <button type="button" className="cm-upgrade" onClick={() => openWebPath('/pricing')}>
            <IconStar size={14} />
            {t('Upgrade')}
          </button>
        )}
        <button type="button" className="cm-more" onClick={() => openWebPath('/pricing#credits')}>
          {t('Buy credits')}
        </button>
      </div>
    </div>
  );
}

export function WelcomeOffer({ variant = 'pill' }: { variant?: 'pill' | 'box' }) {
  const offer = useWelcomeOffer();
  if (!offer) return null;
  const text = t('Sign up free and get {n} credits', { n: formatNumber(offer.credits) });
  const sub = t('Enough for about {n} summaries or {decks} slide decks. No card needed.', {
    n: formatNumber(offer.credits),
    decks: formatNumber(Math.floor(offer.credits / 3)),
  });
  if (variant === 'box') {
    return (
      <div className="welcome-box">
        <span className="wb-icon">
          <IconGift size={18} />
        </span>
        <span>
          <b>{t('New here? You get {n} free credits', { n: formatNumber(offer.credits) })}</b>
          <small>
            {sub} {t('Valid for {days} days.', { days: offer.days })}
          </small>
        </span>
      </div>
    );
  }
  return (
    <span className="welcome-pill">
      <IconGift size={15} />
      <b>{text}</b>
      <span className="wo-sub">{t('No card needed')}</span>
    </span>
  );
}

const SEEN_KEY = 'noetix.v2.welcome-seen';
export function WelcomeGift() {
  const credits = useCredits();
  const [seen, setSeen] = useState(() => getKv(SEEN_KEY) === '1');
  const welcome = credits?.welcome;
  if (seen || !welcome) return null;
  const close = () => {
    setKv(SEEN_KEY, '1');
    setSeen(true);
  };
  return (
    <div className="welcome-gift" role="dialog" aria-label={t('Your free credits')}>
      <button type="button" className="icon-btn sm wg-close" onClick={close} aria-label={t('Close')}>
        <IconX size={14} />
      </button>
      <span className="wb-icon">
        <IconGift size={20} />
      </span>
      <b>{t('{n} free credits are yours', { n: formatNumber(welcome.remaining) })}</b>
      <small>
        {t('Use them on summaries, chat, quizzes, flashcards and slides. You see the price on each button before you click.')}
        {welcome.expires_at
          ? ` ${t('They last until {date}.', { date: formatDate(welcome.expires_at, { month: 'long', day: 'numeric' }) })}`
          : ''}
      </small>
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn primary sm" onClick={close}>
          {t('Start studying')}
        </button>
        <button
          type="button"
          className="btn sm"
          onClick={() => {
            close();
            openWebPath('/pricing');
          }}
        >
          {t('See plans')}
        </button>
      </div>
    </div>
  );
}

const packNote = (id: string) => (id === 'credits_1000' ? t('Popular') : id === 'credits_2500' ? t('Best value') : '');

/** Opens Whop's checkout in a new tab; refreshes balance when the user returns. */
export function CreditPacks({
  packs,
  signedIn,
  onSignIn,
}: {
  packs: CreditPack[];
  signedIn: boolean;
  onSignIn: () => void;
}) {
  const [going, setGoing] = useState('');
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    const onFocus = () => {
      void refreshCredits();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  const buy = async (pack: CreditPack) => {
    if (!signedIn) {
      onSignIn();
      return;
    }
    setGoing(pack.id);
    setError(null);
    try {
      const url = await buyCredits(pack.id);
      openExternalUrl(url);
    } catch (cause) {
      setError(cause);
    } finally {
      setGoing('');
    }
  };

  return (
    <>
      <ErrorNote error={error} />
      <div className="grid-auto">
        {packs.map((p) => {
          const note = packNote(p.id);
          return (
            <button key={p.id} type="button" className="pack buy" onClick={() => void buy(p)} disabled={going !== ''}>
              <span className="pack-icon">
                <IconBolt size={18} />
              </span>
              <span style={{ flex: 1 }}>
                <b>{creditsText(p.credits)}</b>
                <small>
                  {note ? `${note} · ` : ''}
                  {t('${price} per 100', { price: ((p.price_usd / p.credits) * 100).toFixed(2) })}
                </small>
              </span>
              {going === p.id ? <span className="spinner" /> : <b className="pack-price">${p.price_usd}</b>}
            </button>
          );
        })}
      </div>
    </>
  );
}

function routeLabel(route: string | null): string {
  switch (route) {
    case 'video_summary':
      return t('Video summary');
    case 'pdf_summary':
      return t('PDF summary');
    case 'webpage_summary':
      return t('Page summary');
    case 'chat':
    case 'pdf_chat':
      return t('Chat message');
    case 'note_draft':
      return t('Note draft');
    case 'quiz':
      return t('Quiz');
    case 'flashcards':
      return t('Flashcards');
    case 'slide_deck':
      return t('Slides');
    case 'pdf_ocr':
      return t('Scanned page');
    default:
      return t('AI action');
  }
}

function kindLabel(kind: CreditEvent['kind']): string {
  switch (kind) {
    case 'welcome':
      return t('Welcome credits');
    case 'purchase':
      return t('Credits bought');
    case 'gift':
      return t('Gift from Noetix');
    case 'refund':
      return t('Refunded purchase');
    default:
      return kind;
  }
}

export function CreditHistory() {
  const [items, setItems] = useState<CreditEvent[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const load = (before?: string) =>
    creditHistory(before)
      .then((page) => {
        setItems((old) => [...(before ? old ?? [] : []), ...page.items]);
        setMore(page.hasMore);
      })
      .catch(setError);
  useEffect(() => {
    void load();
  }, []);
  if (error) return <ErrorNote error={error instanceof ApiError ? error : t('Could not load your credit history')} />;
  if (!items) return <Skeleton shape="rows" count={3} />;
  if (items.length === 0) return <p className="muted" style={{ margin: 0 }}>{t('Nothing spent yet.')}</p>;
  return (
    <div className="credit-history">
      {items.map((e) => (
        <div key={e.id} className="ch-row">
          <span className="ch-what">
            <b>{e.kind === 'spend' ? routeLabel(e.route) : kindLabel(e.kind)}</b>
            <small>
              {formatDate(e.created_at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
              {e.model ? ` · ${e.model}` : ''}
            </small>
          </span>
          <b className={`ch-amount${e.amount > 0 ? ' plus' : ''}`}>
            {e.amount > 0 ? '+' : ''}
            {formatNumber(e.amount)}
          </b>
        </div>
      ))}
      {more && (
        <button type="button" className="btn sm" onClick={() => void load(items[items.length - 1]!.created_at)}>
          {t('Show more')}
        </button>
      )}
    </div>
  );
}
