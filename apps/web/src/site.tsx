import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Session } from '@supabase/supabase-js';
import {
  ArrowDownToLine, ArrowRight, AudioLines, Bookmark, Check, CheckCircle2, ChevronDown,
  Clock3, FileText, Highlighter, Loader2, LockKeyhole, Play, Settings2, Sparkles,
} from 'lucide-react';
import { supabase, supabaseConfigured } from './supabase';
import wordmark from '../../../assets/fullword_notix_withoutbackground.png';
import appIcon from '../../../assets/n_icon_withoutbackground.png';
import videoPreview from '../../../assets/youtube-learning-thumbnail.png';
import { PreferencesPage, getApiBase } from './PreferencesPage';
import { PlanComparison, PlanGrid, PlansProvider } from './Pricing';
import { useCheckout } from './checkout';

declare global {
  interface Window {
    chrome?: { runtime?: { sendMessage: (extensionId: string, message: unknown) => Promise<unknown> } };
  }
}

const extensionId = import.meta.env.VITE_CHROME_EXTENSION_ID as string | undefined;
const storeUrl = import.meta.env.VITE_CHROME_WEB_STORE_URL as string | undefined;

function isHandoff() {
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

async function sendSessionToExtension(session: Session) {
  const params = new URLSearchParams(window.location.search);
  if (!extensionId) throw new Error('The extension ID is not configured. Set VITE_CHROME_EXTENSION_ID in apps/web/.env and restart the website.');
  if (!window.chrome?.runtime?.sendMessage) throw new Error('This page cannot message Chrome extensions. Open Noetix in Chrome or Edge and retry.');
  try {
    const result = await window.chrome.runtime.sendMessage(extensionId, {
      type: 'NOETIX_AUTH_SUCCESS', accessToken: session.access_token,
      refreshToken: session.refresh_token, destination: params.get('destination'), contentType: params.get('contentType'),
    });
    if ((result as { ok?: boolean } | undefined)?.ok !== true) throw new Error('The extension rejected the sign-in handoff.');
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : '';
    throw new Error(`Could not connect to the configured extension (${extensionId}). Check the installed extension ID and allow ${window.location.origin} in externally_connectable, then rebuild and reload the extension.${message ? ` Browser detail: ${message}` : ''}`);
  }
}

function Brand({ compact = false }: { compact?: boolean }) {
  return <a className={`brand${compact ? ' brand-compact' : ''}`} href="/" aria-label="Noetix home"><img src={compact ? appIcon : wordmark} alt="Noetix"/></a>;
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
  const avatarUrl = session?.user?.user_metadata?.avatar_url as string | undefined;
  const userInitial = (session?.user?.email?.[0] || 'N').toUpperCase();

  return <header className="site-header"><div className="nav wrap"><Brand/><nav aria-label="Main navigation"><a href="/#features">Features</a><a href="/#how-it-works">How It Works</a><a href="/pricing" className={currentPath === '/pricing' ? 'active' : ''} aria-current={currentPath === '/pricing' ? 'page' : undefined}>Pricing</a></nav><div className="nav-actions">{session && <a className={`nav-preferences${currentPath === '/account/preferences' ? ' active' : ''}`} href="/account/preferences" aria-current={currentPath === '/account/preferences' ? 'page' : undefined}><Settings2 size={15}/>Preferences</a>}<a className={`nav-signin${currentPath === '/account/billing' || currentPath === '/login' ? ' active' : ''}`} href={session ? '/account/billing' : '/login'}>{session ? <span className="nav-user-badge"><UserNavAvatar avatarUrl={avatarUrl} userInitial={userInitial}/><span>My account</span></span> : 'Sign In'}</a><a className="button button-primary nav-cta" href={storeUrl || '#pricing'}>{storeUrl ? 'Get Started' : 'Explore Noetix'}<ArrowRight size={15}/></a></div></div></header>;
}

function ProductPreview() {
  return <section className="preview-shell wrap" aria-label="Noetix product preview">
    <div className="browser-bar"><div className="window-dots"><i/><i/><i/></div><div className="address-bar"><LockKeyhole size={12}/>youtube.com/watch?v=3jL8z1d0XkM</div><div className="browser-actions"><span>↗</span><span className="browser-extension"><img src={appIcon} alt=""/></span></div></div>
    <div className="product-preview">
      <div className="video-stage">
        <div className="video-frame"><img className="video-artwork" src={videoPreview} alt="Preview of a lecture video about modern language models"/><div className="video-topline"><span>Lecture Series 04</span><span>4K 60FPS</span></div><button className="video-play" aria-label="Play preview"><Play size={20} fill="currentColor"/></button><div className="video-controls"><div className="video-progress"><span/></div><div className="video-control-row"><span><Play size={14} fill="currentColor"/> <AudioLines size={15}/> 08:42 / 24:15</span><span>CC　⚙　⛶</span></div></div></div>
        <div className="video-details"><h2>The Architecture of Modern LLMs: Attention, Transformers, and Latent Reasoning</h2><div className="channel-row"><span className="channel-avatar">AI</span><strong>Applied Cognitive Research</strong><span>•</span><span>142k views</span><span>•</span><span>Streamed 2 days ago</span><span className="video-chip"><Bookmark size={13}/> Save</span></div></div>
        <div className="comment-snippet">Featured comment: “The visual breakdown at 08:40 makes self-attention finally click.” <span>Read thread</span></div>
      </div>
      <aside className="companion-preview"><div className="companion-header"><div className="companion-brand"><img src={appIcon} alt=""/><strong>Noetix Sidebar</strong><span>Active</span></div><span className="companion-utility">•••</span></div><div className="synthesis-card"><div className="synthesis-title"><span><Sparkles size={14}/> Executive Synthesis</span><small>98% confidence</small></div><p>Modern LLMs decompose sequence prediction into orthogonal multi-head subspace projections. Feed-forward layers act as associative memory key-value retrieval banks.</p></div><div className="chapter-title">Key Markers &amp; Chapters <small>4 timestamps</small></div><div className="chapter-row"><time>02:15</time><span>Attention Mechanisms</span><Play size={13}/></div><div className="chapter-row"><time>08:40</time><span>Transformer Blocks &amp; Weights</span><AudioLines size={13}/></div><div className="chapter-row"><time>16:05</time><span>Inference Latency Trade-offs</span><Play size={13}/></div><div className="tag-row"><span>#SelfAttention</span><span>#KV-Cache</span><span>#Transformers</span></div><button className="notion-button"><ArrowDownToLine size={14}/> Export to Notion</button><small className="sync-status"><i/> Ready</small></aside>
    </div>
  </section>;
}

function ChromeIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="chrome-icon" aria-hidden="true">
      <path d="M12 0C8.21 0 4.831 1.757 2.632 4.501l3.953 6.848A5.454 5.454 0 0 1 12 6.545h10.691A12 12 0 0 0 12 0z" fill="#EA4335" />
      <path d="M1.931 5.47A11.943 11.943 0 0 0 0 12c0 6.012 4.42 10.991 10.189 11.864l3.953-6.847a5.45 5.45 0 0 1-6.865-2.29z" fill="#34A853" />
      <path d="M15.273 7.636a5.446 5.446 0 0 1 1.45 7.09l.002.001h-.002l-5.344 9.257c.206.01.413.016.621.016 6.627 0 12-5.373 12-12 0-1.54-.29-3.011-.818-4.364z" fill="#FBBC05" />
      <circle cx="12" cy="12" r="5.454" fill="#ffffff" />
      <circle cx="12" cy="12" r="4.364" fill="#4285F4" />
    </svg>
  );
}

function HomePage({ session }: { session: Session | null }) {
  const [connectionMessage, setConnectionMessage] = useState('');
  const [connecting, setConnecting] = useState(false);

  async function handleInstallOrConnect() {
    if (storeUrl) {
      window.open(storeUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    if (session) {
      setConnecting(true);
      setConnectionMessage('');
      try {
        await sendSessionToExtension(session);
        setConnectionMessage('Connected. Return to the Noetix extension to continue.');
      } catch (cause) {
        setConnectionMessage(cause instanceof Error ? cause.message : 'Could not connect to the extension.');
      } finally {
        setConnecting(false);
      }
    } else {
      window.location.assign('/login');
    }
  }

  return <>
    <main>
      <section className="hero wrap">
        <div className="announcement"><Sparkles size={14}/> Introducing Noetix 1.0 — Your AI Knowledge Companion</div>
        <h1>Turn what you watch and read into knowledge.</h1>
        <p>Noetix helps you capture ideas from YouTube, understand them with AI, and keep everything organized in the tools you already love.</p>
        <div className="hero-actions">
          {storeUrl ? (
            <a className="button button-primary hero-btn-primary" href={storeUrl} target="_blank" rel="noopener noreferrer">
              <ChromeIcon size={19} />
              <span>Install extension</span>
            </a>
          ) : (
            <button className="button button-primary hero-btn-primary" onClick={() => void handleInstallOrConnect()} disabled={connecting}>
              {connecting ? <Loader2 size={18} className="button-spinner" /> : <ChromeIcon size={19} />}
              <span>{connecting ? 'Connecting…' : 'Install extension'}</span>
            </button>
          )}
          <a className="button button-light hero-btn-secondary" href="#features">
            <Sparkles size={16} className="btn-sparkle" />
            <span>Explore Features</span>
          </a>
        </div>
        {connectionMessage && (
          <div className={`connection-message ${connectionMessage.toLowerCase().includes('connect') && !connectionMessage.toLowerCase().includes('could not') ? 'success' : 'error'}`} role="status">
            {connectionMessage.toLowerCase().includes('connect') && !connectionMessage.toLowerCase().includes('could not') ? <CheckCircle2 size={15} /> : null}
            <span>{connectionMessage}</span>
          </div>
        )}
      </section>
      <ProductPreview/>
      <section className="section wrap" id="features"><div className="section-kicker">CAPABILITIES</div><h2 className="section-title">Engineered for deep study, not surface scanning.</h2><p className="section-lead">A focused companion that captures high-signal ideas while you watch, then turns them into useful notes.</p><div className="capability-grid"><article className="capability-card"><div className="cap-icon"><Play size={21}/></div><h3>YouTube intelligence</h3><p>Turn a video into a clear, structured summary and jump back to pivotal moments.</p><ul><li><Check/>Timestamped transcript and highlights</li><li><Check/>Contextual questions about the video</li><li><Check/>Key takeaways and concepts</li></ul><span className="card-note"><Clock3/> Source-linked insights</span></article><article className="capability-card"><div className="cap-icon"><Highlighter size={21}/></div><h3>Focused review</h3><p>Keep important passages and your own notes together with the source video.</p><ul><li><Check/>Save transcript highlights</li><li><Check/>Write notes as you review</li><li><Check/>Return to timestamped moments</li></ul><span className="card-note"><Bookmark/> Your notes stay with the video</span></article><article className="capability-card"><div className="cap-icon"><ArrowDownToLine size={21}/></div><h3>Export anywhere</h3><p>Take your structured notes to the tools you already use.</p><ul><li><Check/>Markdown and plain text downloads</li><li><Check/>Notion export</li><li><Check/>Obsidian-compatible Markdown</li></ul><span className="card-note"><FileText/> Open formats, ready to keep</span></article></div></section>
      <section className="workflow-section" id="how-it-works"><div className="wrap section"><div className="section-kicker">CALM WORKFLOW</div><h2 className="section-title">How Noetix transforms browsing into understanding</h2><p className="section-lead">Three effortless steps that integrate with your daily learning rhythm without breaking your flow.</p><div className="workflow-grid"><article><div className="workflow-card-head"><span className="step-number">01</span><Play className="workflow-icon"/></div><h3>Capture</h3><p>Open a YouTube video in your browser. The Noetix companion rests silently until summoned.</p><span className="workflow-note">Open the Noetix side panel</span></article><article><div className="workflow-card-head"><span className="step-number">02</span><Sparkles className="workflow-icon"/></div><h3>Understand</h3><p>Let Noetix AI generate summaries, extract timestamps, and clarify key ideas in seconds.</p><span className="workflow-note">Real-time contextual synthesis</span></article><article><div className="workflow-card-head"><span className="step-number">03</span><Bookmark className="workflow-icon"/></div><h3>Keep It</h3><p>Save your notes and highlights, then export structured content to the tools you use.</p><span className="workflow-note">Markdown · Notion · Obsidian</span></article></div></div></section>
      <section className="pricing-section" id="pricing"><div className="wrap section"><div className="section-kicker">FAIR &amp; TRANSPARENT</div><h2 className="section-title">Simple plans for curious minds.</h2><p className="section-lead">Start free, then upgrade for more AI credits, stronger models, Obsidian and Notion export, and more room for highlights and notes.</p><AccountPlans session={session}/><a className="pricing-details-link" href="/pricing">View full pricing &amp; feature comparison<ArrowRight size={15}/></a></div></section>
      <section className="faq-section wrap section" id="faq"><div className="section-kicker">FAQ</div><h2 className="section-title">Frequently asked questions</h2><p className="section-lead">Everything you need to know before you start.</p><div className="faq-list"><details><summary>What can I do before signing in?<ChevronDown/></summary><p>Process one video per extension installation and review its transcript and summary. Sign in when you want to save or export.</p></details><details><summary>Where does my saved content go?<ChevronDown/></summary><p>Your transcripts and summaries are attached to your Noetix account after you sign in. Notion exports require connecting your workspace.</p></details><details><summary>Are paid plans available?<ChevronDown/></summary><p>Yes. Pick a plan above and pay on a secure checkout page with a Visa or Mastercard, Apple Pay or Google Pay. Cancel any time and keep access until the end of the period.</p></details><details><summary>Do you store my YouTube history?<ChevronDown/></summary><p>No. Noetix processes the specific video you choose. It does not scan your browsing or YouTube history.</p></details></div></section>
      <section className="closing-cta wrap"><div><span className="section-kicker">UNDERSTAND MORE. REMEMBER BETTER.</span><h2>Keep the ideas that matter.</h2><p>Start with a video and see what you can take away.</p></div><a className="button button-primary" href={storeUrl || '/login'}>{storeUrl ? 'Get Started Free' : 'Get Started'}<ArrowRight size={16}/></a></section>
    </main><footer className="site-footer"><div className="wrap footer-content"><Brand/><span>Understand More. Remember Better.</span><a href="/login">Account sign in</a></div></footer>
  </>;
}

function LoginPage({ handoff, session, authError, nextPath }: { handoff: boolean; session: Session | null; authError: string; nextPath?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(authError);
  const [complete, setComplete] = useState(false);
  useEffect(() => { setError(authError); }, [authError]);
  useEffect(() => {
    if (!session || handoff) return;
    const requestedNext = new URLSearchParams(window.location.search).get('next') || nextPath;
    if (requestedNext?.startsWith('/') && !requestedNext.startsWith('//')) window.location.replace(requestedNext);
    else if (isFirstSignIn(session) && !hasCompletedPreferences(session.user.id)) window.location.replace('/account/preferences?welcome=1');
    else window.location.replace('/');
  }, [session, handoff]);
  useEffect(() => {
    if (!handoff || !session || complete) return;
    let active = true;
    void sendSessionToExtension(session).then(() => { if (active) setComplete(true); }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Could not connect to the extension.'); });
    return () => { active = false; };
  }, [handoff, session, complete]);
  async function signIn() {
    setBusy(true); setError('');
    const next = new URLSearchParams(window.location.search).get('next') || nextPath;
    const callbackQuery = handoff ? window.location.search : next?.startsWith('/') && !next.startsWith('//') ? `?next=${encodeURIComponent(next)}` : '';
    const redirectTo = `${window.location.origin}/login${callbackQuery}`;
    const { error: signInError } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo, queryParams: { prompt: 'select_account' } } });
    if (signInError) { setError(signInError.message); setBusy(false); }
  }
  return <main className="auth-page"><div className="auth-wrap"><div className="auth-card"><Brand compact/><h1>{complete ? 'You’re signed in.' : 'Welcome to Noetix'}</h1><p>{complete ? 'Return to the extension to finish your export.' : handoff ? 'Sign in to save your transcript and summary to your account, then return to the extension to export.' : 'Sign in to turn what you watch into knowledge you can keep.'}</p>{!supabaseConfigured && <div className="inline-error">Add the Supabase URL and publishable key to the web app environment before signing in.</div>}{error && <div className="inline-error" role="alert">{error}</div>}{complete ? <a className="button button-primary full-button" href="/">Back to Noetix</a> : <button className="google-button" onClick={() => void signIn()} disabled={busy || !supabaseConfigured}><GoogleMark/>{busy ? 'Connecting to Google…' : 'Continue with Google'}</button>}<div className="terms-copy">By continuing, you agree to Noetix’s <a href="#terms">Terms of Service</a> and <a href="#privacy">Privacy Policy</a>.</div></div><div className="privacy-note"><LockKeyhole size={14}/><span>Noetix uses Google OAuth. We never access your Google password or private browsing.</span></div><a className="auth-return" href="/">Back to Noetix</a></div></main>;
}

function GoogleMark() { return <svg className="google-mark" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.36 5.36 0 0 1-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09Z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z"/><path fill="#FBBC05" d="M5.84 14.09a6.6 6.6 0 0 1 0-4.18V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.85Z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84C6.71 7.3 9.14 5.38 12 5.38Z"/></svg>; }

interface BillingOverview {
  plan: { id: string; name: string };
  period_end: string;
  status?: string;
  cancel_at_period_end?: boolean;
  subscription?: { provider: string | null; manage_url: string | null } | null;
  credits: { balance: number; monthly_allowance: number };
}

const PAYMENT_POLL_MS = 2000;
const PAYMENT_POLL_TRIES = 10;

/**
 * The signed-in user's plan and credits. After a checkout the paid plan arrives by webhook a
 * moment later, so with `awaitPlan` it keeps asking until the plan matches (or gives up).
 */
function useBilling(session: Session | null, awaitPlan: string | null = null): { billing: BillingOverview | null; timedOut: boolean } {
  const [billing, setBilling] = useState<BillingOverview | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const token = session?.access_token;
  useEffect(() => {
    if (!token) return;
    let active = true;
    let tries = 0;
    let timer: number | undefined;
    const retry = () => {
      if (!awaitPlan) return;
      if (++tries < PAYMENT_POLL_TRIES) timer = window.setTimeout(() => void load(), PAYMENT_POLL_MS);
      else setTimedOut(true);
    };
    const load = async () => {
      try {
        const res = await fetch(`${getApiBase()}/billing/me`, { headers: { Authorization: `Bearer ${token}` } });
        const body = res.ok ? ((await res.json()) as BillingOverview | null) : null;
        if (!active) return;
        if (body?.plan && body.credits) setBilling(body);
        if (body?.plan?.id !== awaitPlan) retry();
      } catch {
        if (active) retry();
      }
    };
    void load();
    return () => { active = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [token, awaitPlan]);
  return { billing, timedOut };
}

/** Someone on a renewing paid plan changes plans through their subscription, never a second checkout. */
const renewsOnPaidPlan = (billing: BillingOverview | null) =>
  Boolean(billing && billing.plan.id !== 'free' && billing.status !== 'cancelled' && !billing.cancel_at_period_end);

function Plans({ session, billing, assumeFree = false }: { session: Session | null; billing: BillingOverview | null; assumeFree?: boolean }) {
  const checkout = useCheckout(session);
  const manageUrl = billing?.subscription?.manage_url ?? null;
  return (
    <PlanGrid
      signedIn={Boolean(session)}
      currentPlanId={session ? billing?.plan.id ?? (assumeFree ? 'free' : undefined) : null}
      storeUrl={storeUrl}
      checkout={checkout}
      change={renewsOnPaidPlan(billing) ? { url: manageUrl } : undefined}
    />
  );
}

function AccountPlans({ session }: { session: Session | null }) {
  const { billing } = useBilling(session);
  return <Plans session={session} billing={billing} />;
}

const formatCredits = (credits: number) => (credits >= 100 ? Math.round(credits).toLocaleString('en-US') : String(Math.round(credits * 10) / 10));

function BillingPage({ session }: { session: Session | null }) {
  const returned = new URLSearchParams(window.location.search).get('checkout') === 'success' ? new URLSearchParams(window.location.search).get('plan') : null;
  const awaitPlan = returned && /^[a-z0-9_-]{1,32}$/.test(returned) ? returned : null;
  const { billing, timedOut } = useBilling(session, awaitPlan);
  if (!session) return <LoginPage handoff={false} session={null} authError="Sign in to view your account."/>;
  const paid = Boolean(billing && billing.plan.id !== 'free');
  const endsOn = billing ? new Date(billing.period_end).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  const cancelling = Boolean(billing?.cancel_at_period_end || billing?.status === 'cancelled');
  const manageUrl = billing?.subscription?.manage_url ?? null;
  const confirming = Boolean(awaitPlan) && billing?.plan.id !== awaitPlan;
  const notice = awaitPlan
    ? confirming
      ? (timedOut ? 'Payment received. Your plan will update in a moment; refresh this page shortly.' : 'Confirming your payment…')
      : `You’re all set. Welcome to the ${billing?.plan.name} plan.`
    : null;
  const planBlurb = !billing ? 'Loading your plan…'
    : !paid ? 'You’re on the Free plan. Upgrade any time for more AI credits, stronger models and more room for highlights and notes.'
    : cancelling ? `Your subscription is cancelled and stays active until ${endsOn}.`
    : billing.status === 'past_due' ? 'Your last payment did not go through. Update your payment method to keep your plan.'
    : `Your subscription renews on ${endsOn}.`;
  return <main className="account-page wrap"><div className="section-kicker">YOUR ACCOUNT</div><h1>Billing &amp; plans</h1><p className="account-email">Signed in as <strong>{session.user.email}</strong></p><section className="billing-current"><div><span className="section-kicker">CURRENT PLAN</span><h2>{billing ? `${billing.plan.name} plan` : 'Free account'}</h2>{notice && <p className={`billing-notice${confirming ? '' : ' is-done'}`} role="status">{notice}</p>}<p>{planBlurb}</p>{paid && manageUrl && <p><a className="billing-manage" href={manageUrl} target="_blank" rel="noreferrer">Manage subscription</a></p>}{billing && <p className="billing-credits"><strong>{formatCredits(billing.credits.balance)}</strong> of {formatCredits(billing.credits.monthly_allowance)} credits left · resets {new Date(billing.period_end).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</p>}</div><span className="account-status"><i/>{paid ? (cancelling ? `Ends ${endsOn}` : 'Active subscription') : 'No active subscription'}</span></section><div className="account-plans"><div className="section-kicker">PLANS</div><h2>More room to learn.</h2><Plans session={session} billing={billing} assumeFree/></div><button className="button button-outline signout-button" onClick={async () => { await supabase.auth.signOut(); window.location.assign('/'); }}>Sign out</button></main>;
}

function PricingPage({ session, currentPath }: { session: Session | null; currentPath?: string }) {
  return <><Navigation session={session} currentPath={currentPath || '/pricing'}/><main className="pricing-route">
    <section className="wrap pricing-route-heading"><div className="section-kicker"><i/> PRICING PLANS</div><h1>Predictable pricing for curious minds</h1><p>Start free, then pick the plan that fits how much you learn. Higher plans add more AI credits, stronger models, Obsidian and Notion export, and more room for highlights and notes.</p></section>
    <section className="wrap"><AccountPlans session={session}/></section>
    <section className="wrap comparison-section"><div className="section-kicker">FULL COMPARISON</div><h2>Compare every plan</h2><p>See exactly what each plan includes, from monthly AI credits to the models you can choose.</p><PlanComparison/></section>
    <section className="wrap integration-detail"><div className="integration-copy"><span className="section-kicker">NATIVE INTEGRATIONS</span><h2>Take your notes to your second brain</h2><p>Export a clean Markdown file, create a Notion page, or keep an Obsidian-compatible note. Noetix keeps the source video and timestamps with your takeaways.</p><div className="integration-tags"><span>#Markdown</span><span>#Notion</span><span>#Obsidian</span></div></div><div className="integration-code"><div><span>video-notes.md</span><span className="ready-dot">READY</span></div><pre>{`---\ntitle: "Attention Mechanisms"\nsource: "youtube.com/watch?v=..."\ntags: [learning, ai]\n---\n\n## Key takeaways\n- Review ideas with timestamps.\n- Keep the source beside your notes.`}</pre></div></section>
    <section className="wrap pricing-faq"><div className="section-kicker">QUESTIONS</div><h2>Pricing, plans, and your content</h2><div className="faq-list"><details><summary>How much do the paid plans cost?<ChevronDown/></summary><p>Starter is $3 a month, Pro is $7, Max is $15 and Ultimate is $20. Free is free forever. Cards are charged in US dollars; the Egyptian pound amounts shown are estimates. If you pay from Egypt, use a card enabled for online payments, Apple Pay or Google Pay.</p></details><details><summary>Can I subscribe today?<ChevronDown/></summary><p>Yes. Sign in, choose a plan and pay on a secure checkout page with a Visa or Mastercard, Apple Pay or Google Pay. Your plan activates within moments, and you can cancel any time.</p></details><details><summary>What are AI credits?<ChevronDown/></summary><p>Each summary, chat reply or note draft uses credits based on the model and the length of the text. Lighter models use very few; premium models use more. Credits refresh every month.</p></details><details><summary>How do exports work?<ChevronDown/></summary><p>Download Markdown or TXT, export to a connected Notion workspace, or create an Obsidian-compatible Markdown file.</p></details><details><summary>Does Noetix store my YouTube history?<ChevronDown/></summary><p>No. Noetix processes only the specific video you choose and does not scan your browsing history.</p></details></div></section>
    <section className="wrap pricing-cta"><div><span className="section-kicker">GET STARTED</span><h2>Keep the ideas that matter.</h2><p>Add the Noetix companion and start with a video.</p></div><a className="button button-primary" href={storeUrl || (session ? '/account/billing' : '/login')}>Get started free<ArrowRight size={15}/></a></section>
  </main><footer className="site-footer"><div className="wrap footer-content"><Brand/><span>Understand More. Remember Better.</span><a href="/login">Account sign in</a></div></footer></>;
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState('');
  const [path, setPath] = useState(() => window.location.pathname);
  const handoff = isHandoff();

  useEffect(() => {
    const transitionTo = (nextPath: string, hash?: string) => {
      const applyUpdate = () => {
        setPath(nextPath);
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
      transitionTo(destination.pathname, destination.hash);
    };

    const onPopState = () => transitionTo(window.location.pathname, window.location.hash);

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

  if (!authReady && (path === '/login' || path.startsWith('/account/'))) {
    return <main className="auth-loading-screen" role="status"><Brand compact/><span>Loading your account…</span></main>;
  }

  let page;
  if (path === '/login') page = <LoginPage handoff={handoff} session={session} authError={authError}/>;
  else if (path === '/pricing') page = <PricingPage session={session} currentPath={path}/>;
  else if (path === '/account/preferences') page = session ? <><Navigation session={session} currentPath={path}/><PreferencesPage session={session}/></> : <LoginPage handoff={false} session={null} authError="Sign in to manage your preferences." nextPath="/account/preferences"/>;
  else if (path === '/account/billing') page = <><Navigation session={session} currentPath={path}/><BillingPage session={session}/></>;
  else page = <><Navigation session={session} currentPath={path}/><HomePage session={session}/></>;

  return <PlansProvider><div className="route-transition" key={path}>{page}</div></PlansProvider>;
}
