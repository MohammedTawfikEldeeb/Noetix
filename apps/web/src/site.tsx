import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Session } from '@supabase/supabase-js';
import { LogOut, ArrowRight, Check, ChevronDown, Download, FileText, Highlighter, LockKeyhole, Menu, MessageCircle, Settings2, Sparkles, X } from 'lucide-react';
import { supabase, supabaseConfigured } from './supabase';
import { identifyUser, resetAnalytics, trackEvent, trackPageView } from './analytics';
import { setSentryUser } from './sentry';
import { Brand, SiteFooter, storeUrl } from './shared';
// The lazy pages' styles stay in the main stylesheet: loaded later, they would override theme.css.
import './preferences.css';
import { connectExtension, notifyExtensionNotionStatus, useExtensionSync } from './extension-connect';
import { HomePage } from './landing/HomePage';
import { FeaturePage } from './landing/FeaturePage';
import { FEATURES } from './landing/features';
import { useReveal } from './landing/motion';
import { getApiBase } from './api-base';
import { PlanComparison, PlanGrid, PlansProvider, usePlans } from './Pricing';
import { ContactPage, PrivacyPage, RefundPage, TermsPage } from './LegalPages';
import { useCheckout } from './checkout';
import { CancelSubscription } from './CancelSubscription';
import { priceText, useCurrency } from './currency';
import { watchForRemoteSignOut } from './session-watch';
import { recordSignIn } from './record-sign-in';
import { TrialHandoffCard, TrialWelcome } from './TrialWelcome';
import { loadTrialWelcome, markTrialWelcomeSeen, type TrialWelcomeInfo } from './trial-welcome';
import { applyPageMeta, isPrivatePath } from './seo';
import { getLocale, localePath, splitLocale, t } from './i18n';
import { LanguageSwitcher } from './i18n/LanguageSwitcher';
import './billing/billing-alerts.css';
import './library/library.css';
import type { SourceType } from './library/library.types';

// Only signed-in visitors need these, so the public pages do not download them.
const LibraryPage = lazy(() => import('./library/LibraryPage').then((module) => ({ default: module.LibraryPage })));
const PreferencesPage = lazy(() => import('./PreferencesPage').then((module) => ({ default: module.PreferencesPage })));


function parseLibraryRoute(pathname: string): {
  isLibrary: boolean;
  selected: { sourceType: SourceType; sourceId: string } | null;
} {
  if (pathname === '/library' || pathname === '/library/') {
    return { isLibrary: true, selected: null };
  }
  const match = pathname.match(/^\/library\/(youtube|webpage|pdf)\/([^/]+)\/?$/);
  if (!match) return { isLibrary: false, selected: null };
  let sourceId = match[2]!;
  try {
    sourceId = decodeURIComponent(sourceId);
  } catch {
    /* Leave raw segment if malformed percent-encoding. */
  }
  return { isLibrary: true, selected: { sourceType: match[1] as SourceType, sourceId } };
}


function isHandoff() {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('handoff') === '1';
}

function isFirstSignIn(session: Session) {
  const createdAt = Date.parse(session.user.created_at || '');
  const lastSignInAt = Date.parse(session.user.last_sign_in_at || '');
  const now = Date.now();
  return Number.isFinite(createdAt) && now - createdAt >= 0 && now - createdAt < 10 * 60 * 1000
    && (!Number.isFinite(lastSignInAt) || Math.abs(lastSignInAt - createdAt) < 5 * 60 * 1000);
}

function preferencesOnboardingKey(userId: string) {
  return `noetix.preferences.onboarding.v1.${userId}`;
}

function hasCompletedPreferences(userId: string) {
  try { return localStorage.getItem(preferencesOnboardingKey(userId)) === 'complete'; }
  catch { return false; }
}


function UserNavAvatar({ avatarUrl, userInitial }: { avatarUrl?: string; userInitial: string }) {
  const [failed, setFailed] = useState(false);
  if (!avatarUrl || failed) {
    return <span className="nav-user-initial">{userInitial}</span>;
  }
  return (
    <img
      src={avatarUrl}
      alt=""
      className="nav-user-avatar"
      onError={() => setFailed(true)}
    />
  );
}

function Navigation({ session, currentPath }: { session: Session | null; currentPath?: string }) {
  const [open, setOpen] = useState(false);
  const avatarUrl = session?.user?.user_metadata?.avatar_url as string | undefined;
  const userInitial = (session?.user?.email?.[0] || 'N').toUpperCase();
  const close = () => setOpen(false);

  return <header className={`site-header${open ? ' nav-open' : ''}`}><div className="nav wrap"><Brand/>
    <button className="nav-toggle" type="button" aria-label={open ? t('Close menu') : t('Open menu')} aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? <X size={20}/> : <Menu size={20}/>}</button>
    <div className="nav-panel">
      <nav aria-label={t('Main navigation')} onClick={close}>{session && <a href="/library" className={currentPath === '/library' || currentPath?.startsWith('/library/') ? 'active' : ''} aria-current={currentPath?.startsWith('/library') ? 'page' : undefined}>{t('Library')}</a>}<a href={localePath('/#how-it-works')}>{t('How it works')}</a><a href={localePath('/#youtube')}>YouTube</a><a href={localePath('/#web-pages')}>{t('Web pages')}</a><a href={localePath('/#pdf')}>{t('PDFs')}</a><a href={localePath('/#export')}>{t('Export')}</a><a href={localePath('/pricing')} className={currentPath === '/pricing' ? 'active' : ''} aria-current={currentPath === '/pricing' ? 'page' : undefined}>{t('Pricing')}</a></nav>
      <div className="nav-actions" onClick={close}>
        {session && <a className={`nav-preferences${currentPath === '/account/preferences' ? ' active' : ''}`} href="/account/preferences" title={t('Preferences')} aria-current={currentPath === '/account/preferences' ? 'page' : undefined}><Settings2 size={16}/><span className="nav-preferences-label">{t('Preferences')}</span></a>}
        <a className={`nav-signin${session ? ' nav-account' : ''}${currentPath === '/account/billing' || currentPath === '/login' ? ' active' : ''}`} href={session ? '/account/billing' : '/login'} title={session ? t('My account') : undefined}>{session ?<span className="nav-user-badge"><UserNavAvatar avatarUrl={avatarUrl} userInitial={userInitial}/><span>{t('My account')}</span></span> : t('Sign In')}</a>
        <LanguageSwitcher currentPath={currentPath}/>
        <span className="nav-sep" aria-hidden="true"/>
        {session
          // Global: the extension has its own session, and signing out here should end that one too.
          ? <button type="button" className="button button-light nav-cta nav-signout" title={t('Sign out')} onClick={() => void supabase.auth.signOut().then(({ error }) => (error ? supabase.auth.signOut({ scope: 'local' }) : undefined))}><LogOut size={15}/><span>{t('Sign out')}</span></button>
          : <a className="button button-primary nav-cta" href={storeUrl || localePath('/#how-it-works')} onClick={storeUrl ? () => trackEvent('cta_install_clicked', { location: 'nav' }) : undefined}><span>{storeUrl ? t('Get Started') : t('See how it works')}</span><ArrowRight size={15}/></a>}
      </div>
    </div>
  </div></header>;
}


function LoginPage({ handoff, session, authError, nextPath }: { handoff: boolean; session: Session | null; authError: string; nextPath?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(authError);
  const [complete, setComplete] = useState(false);
  const [handoffStatus, setHandoffStatus] = useState('');
  useEffect(() => { setError(authError); }, [authError]);
  useEffect(() => {
    if (!session || handoff) return;
    const requestedNext = new URLSearchParams(window.location.search).get('next') || nextPath;
    if (requestedNext?.startsWith('/') && !requestedNext.startsWith('//')) window.location.replace(requestedNext);
    else if (isFirstSignIn(session) && !hasCompletedPreferences(session.user.id)) window.location.replace('/account/preferences?welcome=1');
    else window.location.replace('/');
  }, [session, handoff]);
  // undefined: not checked yet. A value: the card is up. null: go on and connect.
  const [trial, setTrial] = useState<TrialWelcomeInfo | null | undefined>(undefined);
  useEffect(() => {
    if (!handoff || !session) return;
    let active = true;
    setHandoffStatus('Connecting the extension…');
    // Never holds up the sign-in: a slow or failed check just skips the card.
    const giveUp = new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000));
    void Promise.race([loadTrialWelcome(session.access_token, session.user.id, getApiBase()), giveUp]).then((found) => {
      if (!active) return;
      if (found) { markTrialWelcomeSeen(session.user.id); setHandoffStatus(''); }
      setTrial(found);
    });
    return () => { active = false; };
  }, [handoff, session?.user.id]);
  useEffect(() => {
    if (!handoff || !session || complete || trial !== null) return;
    let active = true;
    const destination = new URLSearchParams(window.location.search).get('destination');
    const wantsNotion = destination === 'notion';

    async function completeHandoff() {
      // Keep this tab open if we still need to chain into Notion OAuth; otherwise return right away.
      await connectExtension(session!, { returnToOrigin: !wantsNotion });
      if (!active) return;

      if (wantsNotion) {
        setHandoffStatus('Checking your Notion connection…');
        try {
          const apiBase = getApiBase();
          const authHeaders = { Authorization: `Bearer ${session!.access_token}` };
          const statusRes = await fetch(`${apiBase}/integrations/notion`, { headers: authHeaders });
          if (statusRes.ok) {
            const notion = (await statusRes.json()) as { connected?: boolean; workspace_name?: string };
            if (notion.connected) {
              await notifyExtensionNotionStatus(session!.user.id, { connected: true, workspace_name: notion.workspace_name }, true);
              if (active) { setHandoffStatus(''); setComplete(true); }
              return;
            }
            // Not connected yet: continue straight into Notion OAuth in the same tab.
            if (active) setHandoffStatus('Continuing to Notion to connect your workspace…');
            const connectRes = await fetch(`${apiBase}/integrations/notion/connect`, { method: 'POST', headers: authHeaders });
            if (connectRes.ok) {
              const body = (await connectRes.json()) as { authorize_url?: string };
              if (body.authorize_url) {
                window.location.assign(body.authorize_url);
                return;
              }
            }
          }
        } catch {
          // Sign-in already succeeded; fall back to returning to the extension.
        }
      }

      if (active) { setHandoffStatus(''); setComplete(true); }
    }

    void completeHandoff().catch((cause) => {
      if (active) {
        setHandoffStatus('');
        setError(cause instanceof Error ? cause.message : 'Could not connect to the extension.');
      }
    });
    return () => { active = false; };
  }, [handoff, session, complete, trial]);
  async function signIn() {
    setBusy(true); setError('');
    const next = new URLSearchParams(window.location.search).get('next') || nextPath;
    const callbackQuery = handoff ? window.location.search : next?.startsWith('/') && !next.startsWith('//') ? `?next=${encodeURIComponent(next)}` : '';
    const redirectTo = `${window.location.origin}/login${callbackQuery}`;
    const { error: signInError } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo, queryParams: { prompt: 'select_account' } } });
    if (signInError) { setError(signInError.message); setBusy(false); }
  }
  return <main className="auth-page"><div className="lp-blobs" aria-hidden="true"><i/><i/><i/></div><div className="auth-split"><div className="auth-wrap"><div className="auth-card"><Brand compact/>{trial ? <TrialHandoffCard info={trial} onContinue={() => { setHandoffStatus('Connecting the extension…'); setTrial(null); }}/> : <><h1>{complete ? 'You’re signed in.' : handoffStatus ? 'Almost there…' : 'Welcome to Noetix'}</h1><p>{handoffStatus || (complete ? (new URLSearchParams(window.location.search).get('destination') ? 'Return to the extension to finish your export.' : 'Noetix in your browser is connected. You can close this tab and return to the extension.') : handoff ? 'Sign in to connect the Noetix extension to your account.' : 'Sign in to turn what you read and watch into knowledge you can keep.')}</p>{!supabaseConfigured && <div className="inline-error">Add the Supabase URL and publishable key to the web app environment before signing in.</div>}{error && <div className="inline-error" role="alert">{error}</div>}{complete ? <a className="button button-primary full-button" href="/">Back to Noetix</a> : <button className="google-button" onClick={() => void signIn()} disabled={busy || Boolean(handoffStatus) || !supabaseConfigured}><GoogleMark/>{busy ? 'Connecting to Google…' : handoffStatus ? 'Connecting…' : 'Continue with Google'}</button>}<div className="terms-copy">By continuing, you agree to Noetix’s <a href="/terms">Terms of Service</a> and <a href="/privacy">Privacy Policy</a>.</div></>}</div><div className="privacy-note"><LockKeyhole size={14}/><span>Noetix uses Google OAuth. We never access your Google password or private browsing.</span></div><a className="auth-return" href="/">Back to Noetix</a></div><aside className="auth-aside" aria-label="What you get with an account"><span className="section-kicker">WITH YOUR ACCOUNT</span><h2>Everything you capture, kept in one place.</h2><ul><li><span><Sparkles size={16}/></span><div><b>Summaries that stay</b><small>Every page, video and PDF summary is saved to your account.</small></div></li><li><span><Highlighter size={16}/></span><div><b>Highlights and notes</b><small>Color-coded passages and timestamped notes, ready when you return.</small></div></li><li><span><MessageCircle size={16}/></span><div><b>Chat with citations</b><small>Ask about any page, video or PDF and jump to the source.</small></div></li><li><span><Download size={16}/></span><div><b>Export anywhere</b><small>Send it all to Notion, Obsidian, Markdown or plain text.</small></div></li></ul><div className="auth-aside-foot"><Check size={14}/> 7-day Pro trial with limited usage, no card needed</div></aside></div></main>;
}

function GoogleMark() { return <svg className="google-mark" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.36 5.36 0 0 1-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09Z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z"/><path fill="#FBBC05" d="M5.84 14.09a6.6 6.6 0 0 1 0-4.18V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.85Z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84C6.71 7.3 9.14 5.38 12 5.38Z"/></svg>; }

interface BillingOverview {
  plan: { id: string; name: string };
  period_start: string;
  period_end: string;
  status?: string;
  cancel_at_period_end?: boolean;
  auto_renew?: boolean;
  can_cancel?: boolean;
  subscription?: { provider: string | null; manage_url: string | null } | null;
  /** Set while the 7-day Pro trial runs. */
  trial?: { ends_at: string; days_left: number } | null;
}

/** One row of GET /billing/entitlements: what the plan allows and what is left of it. */
interface Entitlement {
  key: string;
  label: string;
  noun: string;
  text: string;
  limit: number | null;
  period: string;
  used: number;
  remaining: number | null;
  unlimited: boolean;
  included: boolean;
  resets_at: string | null;
}

const PAYMENT_POLL_DELAYS_MS = [1500, 2500, 4000, 6000, 8000];
const BILLING_TTL_MS = 30_000;

// One request serves every caller within the window (React dev double-mounts, page-to-page navigation).
let billingCache: { token: string; at: number; inFlight: boolean; promise: Promise<BillingOverview | null> } | null = null;
let entitlementsCache: { key: string; at: number; promise: Promise<Entitlement[] | null> } | null = null;

function fetchBilling(token: string, fresh: boolean): Promise<BillingOverview | null> {
  if (billingCache?.token === token && (billingCache.inFlight || (!fresh && Date.now() - billingCache.at < BILLING_TTL_MS))) {
    return billingCache.promise;
  }
  const promise = fetch(`${getApiBase()}/billing/me`, { headers: { Authorization: `Bearer ${token}` } })
    .then((res) => (res.ok ? ((res.json() as Promise<BillingOverview | null>)) : null))
    .catch(() => null);
  const entry = { token, at: Date.now(), inFlight: true, promise };
  billingCache = entry;
  void promise.then((body) => {
    entry.inFlight = false;
    if (!body && billingCache === entry) billingCache = null;
  });
  return promise;
}

function fetchEntitlements(token: string, planId: string | undefined, periodStart: string | undefined): Promise<Entitlement[] | null> {
  const key = `${token}:${planId ?? ''}:${periodStart ?? ''}`;
  if (entitlementsCache?.key === key && Date.now() - entitlementsCache.at < BILLING_TTL_MS) return entitlementsCache.promise;
  const promise = fetch(`${getApiBase()}/billing/entitlements`, { headers: { Authorization: `Bearer ${token}` } })
    .then((res) => (res.ok ? (res.json() as Promise<{ quotas?: Entitlement[] } | null>) : null))
    .then((body) => (Array.isArray(body?.quotas) ? body.quotas : null))
    .catch(() => null);
  const entry = { key, at: Date.now(), promise };
  entitlementsCache = entry;
  void promise.then((quotas) => { if (!quotas && entitlementsCache === entry) entitlementsCache = null; });
  return promise;
}

/**
 * Has the purchase the user just came back from landed? The plan must match, and when they
 * bought from an existing paid period (`since`), the period must have moved on too: renewing
 * the plan they already have changes nothing else, so the plan alone would confirm at once.
 */
function checkoutLanded(billing: BillingOverview | null, awaitPlan: string | null, since: string | null): boolean {
  if (!awaitPlan) return true;
  if (billing?.plan.id !== awaitPlan) return false;
  return !since || new Date(billing.period_start).getTime() !== new Date(since).getTime();
}

/**
 * The signed-in user's plan. After a checkout the new membership arrives by webhook a moment
 * later, so with `awaitPlan` it keeps asking until it has landed (or gives up).
 */
function useBilling(session: Session | null, awaitPlan: string | null = null, since: string | null = null): { billing: BillingOverview | null; timedOut: boolean } {
  const [billing, setBilling] = useState<BillingOverview | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const userId = session?.user?.id ?? null;
  const tokenRef = useRef<string | undefined>(session?.access_token);
  tokenRef.current = session?.access_token;
  useEffect(() => {
    if (!userId || !tokenRef.current) return;
    let active = true;
    let retryIndex = 0;
    let timer: number | undefined;
    setTimedOut(false);
    const retry = () => {
      if (!awaitPlan) return;
      const delay = PAYMENT_POLL_DELAYS_MS[retryIndex++];
      if (delay !== undefined) timer = window.setTimeout(() => void load(), delay);
      else setTimedOut(true);
    };
    const load = async () => {
      const token = tokenRef.current;
      if (!token) return;
      const body = await fetchBilling(token, Boolean(awaitPlan));
      if (!active) return;
      if (body?.plan) setBilling(body);
      if (!checkoutLanded(body, awaitPlan, since)) retry();
    };
    void load();
    return () => { active = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [userId, awaitPlan, since]);
  return { billing, timedOut };
}

/** Someone on a renewing paid plan renews early or upgrades by checkout; cheaper plans go through their subscription. */
const renewsOnPaidPlan = (billing: BillingOverview | null) =>
  Boolean(
    billing &&
    (billing.auto_renew ?? (billing.plan.id !== 'free' && billing.status !== 'cancelled' && !billing.cancel_at_period_end)),
  );

function Plans({ session, billing, assumeFree = false, chosenPlanId }: { session: Session | null; billing: BillingOverview | null; assumeFree?: boolean; chosenPlanId?: string | null }) {
  const currency = useCurrency();
  const checkout = useCheckout(session, currency);
  const manageUrl = billing?.subscription?.manage_url ?? null;
  return (
    <PlanGrid
      signedIn={Boolean(session)}
      currentPlanId={session ? billing?.plan.id ?? (assumeFree ? 'free' : undefined) : null}
      storeUrl={storeUrl}
      checkout={checkout}
      change={renewsOnPaidPlan(billing) ? { url: manageUrl } : undefined}
      chosenPlanId={chosenPlanId}
    />
  );
}

/** The public pricing page only needs the plan list. Choosing a plan opens the billing page, which knows the account. */
function PricingPlans({ session }: { session: Session | null }) {
  return (
    <PlanGrid
      signedIn={Boolean(session)}
      currentPlanId={session ? undefined : null}
      storeUrl={storeUrl}
      billingHref={(planId) => `/account/billing?plan=${encodeURIComponent(planId)}`}
    />
  );
}

const PERIOD_WORD: Record<string, string> = { day: 'today', week: 'this week', month: 'this period', total: 'saved' };

/** What the user has left of each allowance. Rendered straight from the API, so the labels,
 *  the numbers and the wording all come from the same place the backend enforces. Reloaded
 *  when the plan or the billing period changes, so a renewal shows its reset allowances. */
function UsageMeters({ session, planId, periodStart }: { session: Session; planId: string | undefined; periodStart?: string }) {
  const [rows, setRows] = useState<Entitlement[] | null>(null);
  const [failed, setFailed] = useState(false);
  const token = session.access_token;
  useEffect(() => {
    let active = true;
    setFailed(false);
    void fetchEntitlements(token, planId, periodStart).then((quotas) => {
      if (!active) return;
      if (quotas) setRows(quotas);
      else setFailed(true);
    });
    return () => { active = false; };
  }, [token, planId, periodStart]);
  if (!rows) {
    return (
      <p className="usage-status" role="status">
        {failed ? 'Could not load your usage. Refresh the page to try again.' : 'Loading your usage…'}
      </p>
    );
  }
  if (!rows.length) return null;
  return (
    <div className="usage-meters">
      {rows.filter((row) => row.included).map((row) => {
        const pct = row.unlimited || !row.limit ? 0 : Math.min(100, Math.round((row.used / row.limit) * 100));
        const state = row.unlimited ? 'ok' : pct >= 100 ? 'empty' : pct >= 85 ? 'low' : 'ok';
        return (
          <div key={row.key} className={`usage-meter is-${state}`}>
            <p className="usage-meter-row">
              <span className="usage-meter-label">{row.label}</span>
              <span className="usage-meter-value">
                {/* Unlimited actions are not counted; only stored things (period total) have a number. */}
                {row.unlimited
                  ? row.period === 'total' ? `${row.used.toLocaleString('en-US')} ${PERIOD_WORD[row.period]} · Unlimited` : 'Unlimited'
                  : `${row.used.toLocaleString('en-US')} of ${row.limit?.toLocaleString('en-US')} ${PERIOD_WORD[row.period] ?? ''}`}
              </span>
            </p>
            {!row.unlimited && (
              <div
                className="usage-meter-bar"
                role="progressbar"
                aria-label={`${row.label} used`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
              >
                <span style={{ width: `${pct}%` }} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const CHECKOUT_QUERY_KEYS = [
  'checkout',
  'plan',
  'since',
  'success',
  'pending',
  'error_occured',
  'id',
  'order',
  'merchant_order_id',
  'hmac',
];

function stripCheckoutParams(): void {
  const url = new URL(window.location.href);
  let changed = false;
  for (const key of CHECKOUT_QUERY_KEYS) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }
  if (changed) {
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }
}

function BillingPage({ session, search }: { session: Session | null; search: string }) {
  const searchParams = new URLSearchParams(search);
  const paymentFailed = searchParams.get('success') === 'false' || searchParams.get('error_occured') === 'true';
  const paymentPending = !paymentFailed && searchParams.get('pending') === 'true';
  const returned = !paymentFailed && searchParams.get('checkout') === 'success' ? searchParams.get('plan') : null;
  const awaitPlan = returned && /^[a-z0-9_-]{1,32}$/.test(returned) ? returned : null;
  const sinceParam = awaitPlan ? searchParams.get('since') : null;
  const since = sinceParam && !Number.isNaN(Date.parse(sinceParam)) ? sinceParam : null;
  const { billing, timedOut } = useBilling(session, awaitPlan, since);
  const chosen = searchParams.get('plan');
  const chosenPlanId = !awaitPlan && chosen && /^[a-z0-9_-]{1,32}$/.test(chosen) ? chosen : null;
  const plansRef = useRef<HTMLDivElement | null>(null);
  const [usageRequested, setUsageRequested] = useState(false);
  const confirming = Boolean(awaitPlan) && !checkoutLanded(billing, awaitPlan, since);
  const checkoutSettled = Boolean(paymentFailed || (awaitPlan && (!confirming || timedOut)));
  useEffect(() => {
    if (session && checkoutSettled) stripCheckoutParams();
  }, [session, checkoutSettled]);
  useEffect(() => {
    if (chosenPlanId && session) plansRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [chosenPlanId, session]);
  if (!session) return <LoginPage handoff={false} session={null} authError="Sign in to view your account." nextPath={`/account/billing${search}`}/>;
  const trial = billing?.trial ?? null;
  const paid = Boolean(billing && billing.plan.id !== 'free' && !trial);
  const endsOn = billing ? new Date(billing.period_end).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  const autoRenew = renewsOnPaidPlan(billing);
  const cancelled = billing?.status === 'cancelled';
  const oneTimePass = Boolean(paid && !cancelled && !autoRenew);
  const manageUrl = billing?.subscription?.manage_url ?? null;
  // `since` with the same plan id means they renewed the plan they were already on.
  const renewedSamePlan = Boolean(since && billing && billing.plan.id === awaitPlan);
  const notice = paymentFailed
    ? 'Payment was not completed. You were not charged — you can try again.'
    : awaitPlan
      ? confirming
        ? (timedOut
          ? 'Payment received. Your plan will update in a moment; refresh this page shortly.'
          : paymentPending
            ? 'Your payment is pending confirmation…'
            : 'Confirming your payment…')
        : renewedSamePlan
          ? `You’re all set. Your ${billing?.plan.name} plan has renewed and every allowance is reset.`
          : `You’re all set. Welcome to the ${billing?.plan.name} plan.`
      : null;
  const planBlurb = !billing ? 'Loading your plan…'
    : trial ? `Your Pro trial ends on ${endsOn}. After that you move to the Free plan and nothing is charged. Choose a plan below to keep more room and the advanced models.`
    : !paid ? 'You’re on the Free plan. Upgrade any time for more summaries, more chat and premium model credits.'
    : cancelled ? `Auto-renewal is off. You won’t be charged again, and your ${billing.plan.name} plan stays active until ${endsOn}.`
    : billing.status === 'past_due' ? 'Your last payment did not go through. Update your payment method to keep your plan.'
    : oneTimePass ? `Your 30-day pass is active until ${endsOn}. It does not auto-renew — renew or switch plans any time.`
    : `Your subscription renews on ${endsOn}.`;
  const statusLabel = trial
    ? `Trial · ${trial.days_left} ${trial.days_left === 1 ? 'day' : 'days'} left`
    : !paid
    ? 'No active subscription'
    : cancelled
      ? `Ends ${endsOn}`
      : oneTimePass
        ? `Active until ${endsOn}`
        : 'Active subscription';
  return <main className="account-page wrap"><div className="account-links"><a href="/account/preferences"><Settings2 size={14}/> Preferences</a><a href="/pricing"><FileText size={14}/> Compare plans</a></div><div className="section-kicker">YOUR ACCOUNT</div><h1>Billing &amp; plans</h1><p className="account-email">Signed in as <strong>{session.user.email}</strong></p><section className="billing-current"><div><span className="section-kicker">CURRENT PLAN</span><h2>{billing ? `${billing.plan.name} plan` : 'Free account'}</h2>{notice && <p className={`billing-notice${paymentFailed ? ' is-error' : confirming ? '' : ' is-done'}`} role={paymentFailed ? 'alert' : 'status'}>{notice}</p>}<p>{planBlurb}</p>{paid && manageUrl && <p><a className="billing-manage" href={manageUrl} target="_blank" rel="noreferrer">Manage subscription</a></p>}{billing && <details className="billing-usage" onToggle={(event) => { if (event.currentTarget.open) setUsageRequested(true); }}><summary><span className="when-closed">View usage details</span><span className="when-open">Hide usage details</span><ChevronDown size={14} aria-hidden="true"/></summary><div className="billing-meter"><p className="billing-usage-head">What you have used · resets {new Date(billing.period_end).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</p>{usageRequested && <UsageMeters session={session} planId={billing.plan.id} periodStart={billing.period_start}/>}</div></details>}{billing?.can_cancel && !confirming && <CancelSubscription token={session.access_token} apiBase={getApiBase()} planName={billing.plan.name} endsOn={endsOn} onCancelled={() => window.location.reload()}/>}</div><span className="account-status"><i/>{statusLabel}</span></section><div className="account-plans" ref={plansRef}><div className="section-kicker">PLANS</div><h2>More room to learn.</h2><Plans session={session} billing={billing} assumeFree chosenPlanId={chosenPlanId}/></div><button className="button button-outline signout-button" onClick={async () => { await supabase.auth.signOut(); window.location.assign('/'); }}>Sign out</button></main>;
}

function PricingPage({ session, currentPath }: { session: Session | null; currentPath?: string }) {
  const root = useRef<HTMLElement | null>(null);
  const currency = useCurrency();
  const { plans, egpMode } = usePlans();
  useReveal(root);
  const isEgp = currency === 'EGP';
  const isLocalPass = isEgp && egpMode === 'local_pass';
  const paidPricesEgp = (plans ?? [])
    .filter((plan) => (plan.price_usd_monthly ?? 0) > 0 && plan.price_egp_monthly != null)
    .map((plan) => t('{name} is {price}', { name: plan.name, price: priceText(plan, 'EGP') }));
  const priced = (list: string[]) => list.join(t(', '));
  const costAnswer = isLocalPass
    ? (paidPricesEgp.length
      ? t('{prices} for 30 days. Free is free forever. All payments are in Egyptian pounds (EGP).', { prices: priced(paidPricesEgp) })
      : t('Paid plans are priced in Egyptian pounds (EGP) for 30 days of access. Free is free forever.'))
    : isEgp
      ? (paidPricesEgp.length
        ? t('{prices} per month. Free is free forever.', { prices: priced(paidPricesEgp) })
        : t('Paid plans are billed monthly. Free is free forever.'))
      : t('Starter is $5 a month, Pro is $15 and Ultimate is $26. Free is free forever. All payments are in US dollars (USD).');
  const subscribeAnswer = isLocalPass
    ? t('Yes. Sign in, choose a plan and pay on a secure checkout page with Visa, Mastercard, Meeza, or a mobile wallet (Vodafone Cash, Orange Cash, Etisalat Cash, WE Pay). Your plan activates within moments for 30 days with no auto-renewal.')
    : t('Yes. Sign in, choose a plan and pay on a secure checkout page with a Visa or Mastercard, Apple Pay or Google Pay. Your plan activates within moments, and you can cancel any time.');
  return <><Navigation session={session} currentPath={currentPath || '/pricing'}/><main className="pricing-route" ref={root}>
    <div className="pricing-deco" aria-hidden="true"><div className="lp-blobs"><i/><i/></div><div className="lp-grid-bg"/></div>
    <section className="wrap pricing-route-heading lp-rise"><div className="section-kicker"><i/> {t('PRICING PLANS')}</div><h1>{t('Predictable pricing for curious minds')}</h1><p>{t('Start with a free 7-day Pro trial, with limited usage and no card, then pick the plan that fits how much you learn. Plans count what you actually do — summaries, chat messages, transcripts. Higher plans add more of each and include premium credits for the advanced and deep models.')}</p></section>
    <section className="wrap pricing-plans-wrap" data-reveal><PricingPlans session={session}/></section>
    <section className="wrap comparison-section" data-reveal><div className="section-kicker">{t('FULL COMPARISON')}</div><h2>{t('Compare every plan')}</h2><p>{t('See exactly what each plan includes, from how many summaries you get to the models you can choose.')}</p><PlanComparison/></section>
    <section className="wrap integration-detail" data-reveal><div className="integration-copy"><span className="section-kicker">{t('EXPORT')}</span><h2>{t('Take your notes to your second brain')}</h2><p>{t('Markdown and plain text export are free and unlimited on every plan. Obsidian and Notion export are unlimited on every plan too, Free included. Obsidian files carry properties you can search; Notion gets a page per video, article or PDF with sub-pages for each section. Exporting again with the same name replaces the previous export.')}</p>
      <ul className="integration-list"><li><Check size={14}/>{t('Folders: Noetix › YouTube, Web Pages or PDFs')}</li><li><Check size={14}/>{t('Obsidian properties: title, tags, content_type, source_url')}</li><li><Check size={14}/>{t('Notion sub-pages: Highlights, Notes, Summary')}</li></ul></div>
      <div className="mk-obs integration-obs mk-demo" aria-hidden="true" dir="ltr"><div className="mk-tree"><b>Noetix</b><div>▾ Web Pages</div><div className="in">▾ {t('How AI agents remember')}</div><div className="in2 sel">Combined note</div><div>▸ YouTube</div></div>
        <div className="mk-note-doc"><h5>{t('How AI agents remember long conversations')}</h5><dl className="mk-props"><dt>title</dt><dd>{t('How AI agents remember…')}</dd><dt>tags</dt><dd><i>webpage</i><i>noetix</i></dd><dt>content_type</dt><dd>all</dd><dt>source_url</dt><dd className="lnk">learn.example.com/how-agents-remember</dd></dl>
          <h6>Summary</h6><p>{t('Agents shrink a growing conversation so it fits the model’s token limit…')}</p><h6>Highlights</h6><p>{t('“Most tools compact the history once it reaches about 75% of the limit.”')}</p><h6>Notes</h6><p>{t('Compaction starts near 75% of the window.')}</p></div></div></section>
    <section className="wrap pricing-faq" data-reveal><div className="section-kicker">{t('QUESTIONS')}</div><h2>{t('Pricing, plans, and your content')}</h2><div className="faq-list"><details><summary>{t('How much do the paid plans cost?')}<ChevronDown/></summary><p>{costAnswer}</p></details><details><summary>{t('Can I subscribe today?')}<ChevronDown/></summary><p>{subscribeAnswer}</p></details><details><summary>{t('Is there a free trial?')}<ChevronDown/></summary><p>{t('Yes. Every new account gets a 7-day Pro trial with no card. It has its own limits, smaller than the paid Pro plan: in total 20 premium credits for the advanced models, 50 summaries, 50 chat messages, 20 AI note drafts and 50 video transcripts, with unlimited highlights, notes and exports. When the 7 days end you move to the Free plan, and nothing is charged unless you choose a plan.')}</p></details><details><summary>{t('How are the limits counted?')}<ChevronDown/></summary><p>{t('On the standard models, each plan gives you a number of summaries, chat messages, transcripts and note drafts, and you spend one of each when you use it. The advanced and deep models spend premium credits instead. Monthly allowances reset with your billing period; weekly and daily ones reset on a rolling basis.')}</p></details><details><summary>{t('What are the advanced and deep models?')}<ChevronDown/></summary><p>{t('Everyday work runs on the standard models and counts against your summaries or chat messages. The advanced and deep models cost far more to run, so they share one monthly pool of premium credits, and each use spends the model’s price in credits: from 1 for the lighter advanced models, 5 for Claude Sonnet 5.5, 7 for GPT-5.4, 10 for Claude Opus 5.5 and 20 for Claude Fable 5.2 or GPT-6.2 Astra. Deep models need the Ultimate plan. A very long source or conversation counts as one more use for every extra 30,000 tokens. The model menu shows each model’s cost.')}</p></details><details><summary>{t('Do PDFs count differently?')}<ChevronDown/></summary><p>{t('PDF summaries share the same allowance as page and video summaries. The Free plan reads PDFs of up to 50 pages; paid plans read up to 2,000 pages, with deep Q&A on long documents.')}</p></details><details><summary>{t('How do exports work?')}<ChevronDown/></summary><p>{t('Download Markdown or TXT, export to a connected Notion workspace, or create an Obsidian-compatible Markdown file.')}</p></details><details><summary>{t('Does Noetix store my YouTube history?')}<ChevronDown/></summary><p>{t('No. Noetix processes only the page, video or PDF you choose and does not scan your browsing history.')}</p></details></div></section>
    <section className="wrap"><div className="lp-cta" data-reveal><div className="lp-blobs" aria-hidden="true"><i/><i/></div><span className="section-kicker">{t('GET STARTED')}</span><h2>{t('Keep the ideas that matter.')}</h2><p>{t('Start free, then upgrade when you need more summaries and the stronger models.')}</p><div className="hero-actions"><a className="button button-primary hero-btn-primary" href={storeUrl || (session ? '/account/billing' : '/login')} onClick={storeUrl ? () => trackEvent('cta_install_clicked', { location: 'pricing_cta' }) : undefined}><span>{t('Get started free')}</span><ArrowRight size={15}/></a><a className="button button-light hero-btn-secondary" href={localePath('/#how-it-works')}><span>{t('See how it works')}</span></a></div></div></section>
  </main><SiteFooter/></>;
}

function NotFoundPage() {
  return <main className="legal-page wrap"><header className="legal-head"><span className="section-kicker">404</span><h1>Page not found</h1></header><article className="legal-body"><p>This page doesn’t exist or has moved. Go to the <a href="/">home page</a>, see <a href="/pricing">pricing</a>, or <a href="/contact">contact us</a>.</p></article></main>;
}

function AccountLoading() {
  return <main className="auth-loading-screen" role="status"><Brand compact/><span>Loading your account…</span></main>;
}

/** `initialPath` is set only by the build, which renders each public page without a browser. */
export function App({ initialPath }: { initialPath?: string }) {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState('');
  const [path, setPath] = useState(() => splitLocale(initialPath ?? window.location.pathname).path);
  const [search, setSearch] = useState(() => (initialPath ? '' : window.location.search));
  const handoff = isHandoff();

  useEffect(() => {
    const transitionTo = (nextPath: string, nextSearch = '', hash?: string) => {
      const applyUpdate = () => {
        setPath(splitLocale(nextPath).path);
        setSearch(nextSearch);
      };

      const scrollToTarget = (instant = false) => {
        if (hash) {
          const el = document.querySelector(hash);
          if (el) {
            el.scrollIntoView({ behavior: instant ? 'instant' : 'smooth' });
            return;
          }
        }
        window.scrollTo({ top: 0, left: 0, behavior: instant ? 'instant' : 'smooth' });
      };

      const transitionDoc = document as Document & {
        startViewTransition?: (callback: () => void) => { finished: Promise<void>; ready: Promise<void> };
      };

      if (typeof transitionDoc.startViewTransition === 'function') {
        transitionDoc.startViewTransition(() => {
          flushSync(applyUpdate);
          scrollToTarget(true);
        });
      } else {
        applyUpdate();
        requestAnimationFrame(() => scrollToTarget(false));
      }
    };

    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest<HTMLAnchorElement>('a[href]');
      if (!anchor || (anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download')) return;

      const destination = new URL(anchor.href, window.location.href);
      if (destination.origin !== window.location.origin) return;
      // Another language is another page load: the text is fixed for the life of a page.
      if (splitLocale(destination.pathname).locale !== getLocale()) return;

      // Handle same-page hash or top navigation
      if (destination.pathname === window.location.pathname && destination.search === window.location.search) {
        if (destination.hash) {
          const el = document.querySelector(destination.hash);
          if (el) {
            event.preventDefault();
            window.history.pushState({}, '', destination.href);
            el.scrollIntoView({ behavior: 'smooth' });
          }
        } else {
          event.preventDefault();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        return;
      }

      event.preventDefault();
      window.history.pushState({}, '', destination.href);
      transitionTo(destination.pathname, destination.search, destination.hash);
    };

    const onPopState = () => {
      if (splitLocale(window.location.pathname).locale !== getLocale()) { window.location.reload(); return; }
      transitionTo(window.location.pathname, window.location.search, window.location.hash);
    };

    document.addEventListener('click', onClick);
    window.addEventListener('popstate', onPopState);

    if (window.location.hash) {
      requestAnimationFrame(() => {
        document.querySelector(window.location.hash)?.scrollIntoView({ behavior: 'smooth' });
      });
    }

    return () => {
      document.removeEventListener('click', onClick);
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  useEffect(() => {
    let active = true;
    let authEventSeen = false;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      authEventSeen = true;
      if (active) { setSession(nextSession); setAuthReady(true); }
    });
    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active || authEventSeen) return;
      setSession(data.session);
      if (error) setAuthError(error.message);
      setAuthReady(true);
    }).catch((error: unknown) => {
      if (!active) return;
      setAuthError(error instanceof Error ? error.message : 'Could not restore your sign-in session.');
      setAuthReady(true);
    });
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if (hash.get('error_description')) setAuthError(hash.get('error_description') || 'Google sign-in failed.');
    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  useEffect(() => watchForRemoteSignOut(), []);
  useExtensionSync(session, path !== '/login');
  useEffect(() => {
    if (session) void recordSignIn(session, getApiBase());
  }, [session?.user.id, session?.user.last_sign_in_at]);

  const prevUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    trackPageView(path);
    if (path === '/pricing') trackEvent('pricing_viewed');
    applyPageMeta(localePath(path));
  }, [path]);
  useEffect(() => {
    const userId = session?.user?.id ?? null;
    if (userId && prevUserIdRef.current !== userId) {
      identifyUser(userId);
      setSentryUser(userId);
      prevUserIdRef.current = userId;
    } else if (!userId && prevUserIdRef.current !== null) {
      resetAnalytics();
      setSentryUser(null);
      prevUserIdRef.current = null;
    }
  }, [session?.user?.id]);

  const libraryRoute = parseLibraryRoute(path);
  const feature = FEATURES.find((entry) => entry.path === path);

  if (!authReady && isPrivatePath(path)) return <AccountLoading/>;

  let page;
  if (path === '/login') page = <LoginPage handoff={handoff} session={session} authError={authError}/>;
  else if (path === '/pricing') page = <PricingPage session={session} currentPath={path}/>;
  else if (path === '/terms') page = <><Navigation session={session} currentPath={path}/><TermsPage/><SiteFooter/></>;
  else if (path === '/privacy') page = <><Navigation session={session} currentPath={path}/><PrivacyPage/><SiteFooter/></>;
  else if (path === '/refund') page = <><Navigation session={session} currentPath={path}/><RefundPage/><SiteFooter/></>;
  else if (path === '/contact') page = <><Navigation session={session} currentPath={path}/><ContactPage/><SiteFooter/></>;
  else if (libraryRoute.isLibrary) {
    page = session ? (
      <>
        <Navigation session={session} currentPath={path}/>
        <LibraryPage
          session={session}
          selected={libraryRoute.selected}
          onSelect={(next) => {
            const target = next ? `/library/${next.sourceType}/${encodeURIComponent(next.sourceId)}` : '/library';
            if (window.location.pathname !== target) {
              window.history.pushState({}, '', target);
              setPath(target);
            }
          }}
        />
      </>
    ) : (
      <LoginPage handoff={false} session={null} authError="Sign in to open your library." nextPath={`${path}${window.location.search}`}/>
    );
  }
  else if (path === '/account/preferences') page = session ? <><Navigation session={session} currentPath={path}/><PreferencesPage session={session}/></> : <LoginPage handoff={false} session={null} authError="Sign in to manage your preferences." nextPath={`/account/preferences${window.location.search}${window.location.hash}`}/>;
  else if (path === '/account/billing') page = <><Navigation session={session} currentPath={path}/><BillingPage session={session} search={search}/><SiteFooter/></>;
  else if (feature) page = <><Navigation session={session} currentPath={path}/><FeaturePage feature={feature}/><SiteFooter/></>;
  else if (path === '/') page = <><Navigation session={session} currentPath={path}/><HomePage session={session}/><SiteFooter/></>;
  else page = <><Navigation session={session} currentPath={path}/><NotFoundPage/><SiteFooter/></>;

  const routeKey = libraryRoute.isLibrary ? '/library' : path;
  // Not on /login: that tab is only passing through, or handing the session to the extension.
  return <PlansProvider><div className="route-transition" key={routeKey}><Suspense fallback={<AccountLoading/>}>{page}</Suspense></div>{session && path !== '/login' && <TrialWelcome key={session.user.id} session={session}/>}</PlansProvider>;
}
