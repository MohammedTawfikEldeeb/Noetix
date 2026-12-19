import type { ReactNode } from 'react';
import { WelcomeOffer } from '../components/Credits';
import { t } from '../i18n';
import { useEffect, useState } from 'react';
import { LogoMark, Wordmark } from '../components/Logo';
import { connectNotion, getNotion } from '../lib/api';
import { signInWithGoogle, useAuth } from '../lib/auth';
import { connectExtension, notifyExtensionNotionStatus } from '../lib/extension';
import { Link, useRouter } from '../lib/router';
import { supabaseConfigured } from '../lib/supabase';

function safeNext(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/login') ? value : '/';
}

export function LoginPage({ next, embedded = false, about }: { next?: string; embedded?: boolean; about?: ReactNode }) {
  const { session, ready } = useAuth();
  const { search, navigate } = useRouter();
  const target = next ?? safeNext(search.get('next'));
  const handoff = !embedded && search.get('handoff') === '1';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [handoffStatus, setHandoffStatus] = useState('');
  const [complete, setComplete] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!embedded && !handoff && ready && session) navigate(target, { replace: true });
  }, [embedded, handoff, ready, session, target, navigate]);

  useEffect(() => {
    if (!handoff || !ready || !session || complete) return;
    let active = true;
    const wantsNotion = search.get('destination') === 'notion';
    setError('');
    setHandoffStatus(t('Connecting the extension…'));

    async function completeHandoff() {
      await connectExtension(session!, { returnToOrigin: !wantsNotion });
      if (!active) return;

      if (wantsNotion) {
        setHandoffStatus(t('Checking your Notion connection…'));
        try {
          const notion = await getNotion();
          if (!active) return;
          if (notion.connected) {
            await notifyExtensionNotionStatus(session!.user.id, notion, true);
            if (active) {
              setHandoffStatus('');
              setComplete(true);
            }
            return;
          }
          setHandoffStatus(t('Continuing to Notion to connect your workspace…'));
          const { authorize_url } = await connectNotion();
          if (authorize_url) {
            window.location.assign(authorize_url);
            return;
          }
        } catch {
          // Sign-in already succeeded; fall back to returning to the extension.
        }
      }

      if (active) {
        setHandoffStatus('');
        setComplete(true);
      }
    }

    void completeHandoff().catch((cause: unknown) => {
      if (!active) return;
      setHandoffStatus('');
      setError(cause instanceof Error ? cause.message : t('Could not connect to the extension.'));
    });

    return () => {
      active = false;
    };
  }, [handoff, ready, session, complete, search, attempt]);

  const go = async () => {
    setBusy(true);
    setError('');
    try {
      await signInWithGoogle(target, handoff ? window.location.search : undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Could not open Google sign-in.'));
      setBusy(false);
    }
  };

  const title = complete
    ? t('You’re signed in.')
    : handoffStatus
      ? t('Almost there…')
      : embedded
        ? t('Sign in to keep going')
        : t('Welcome to Noetix');

  const copy = handoffStatus
    || (complete
      ? (search.get('destination')
          ? t('Return to the extension to finish your export.')
          : t('Noetix in your browser is connected. You can close this tab and return to the extension.'))
      : handoff
        ? t('Sign in to connect the Noetix extension to your account.')
        : t("Your summaries, notes and slides are saved to your account, so they’re here every time you come back."));

  const card = (
    <div className="auth-card">
      <span style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--ink)' }}><LogoMark size={34} /><Wordmark /></span>
      {about ? <h2 className="login-title">{title}</h2> : <h1>{title}</h1>}
      <p>{copy}</p>
      {!supabaseConfigured && <div className="alert">{t("Sign-in isn’t set up in this build: add the Supabase URL and key to")} <code>.env.development</code>.</div>}
      {error && <div className="alert" role="alert">{error}</div>}
      {complete ? (
        <Link className="btn primary" style={{ width: '100%', justifyContent: 'center' }} to="/">{t('Back to Noetix')}</Link>
      ) : handoff && session && error ? (
        <button type="button" className="btn primary" style={{ width: '100%', justifyContent: 'center' }} onClick={() => setAttempt((a) => a + 1)}>
          {t('Try again')}
        </button>
      ) : (
        <button className="google-btn" onClick={() => void go()} disabled={busy || Boolean(handoffStatus) || !supabaseConfigured}>
          <GoogleMark />{busy ? t('Opening Google…') : handoffStatus ? t('Connecting…') : t('Continue with Google')}
        </button>
      )}
      {!handoff && !complete && <WelcomeOffer variant="box" />}
      <small style={{ color: 'var(--muted-2)' }}>{t("By continuing you agree to the")} <Link to="/terms">{t("Terms")}</Link> and <Link to="/privacy">{t("Privacy Policy")}</Link>.</small>
    </div>
  );

  if (embedded) return <main className="main glow-tr" style={{ display: 'grid', placeItems: 'center', alignContent: 'center', gap: 8, padding: 24, minHeight: '100vh' }}>{card}{about}</main>;
  return <main className="auth">{card}</main>;
}

function GoogleMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.36 5.36 0 0 1-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09Z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z" />
      <path fill="#FBBC05" d="M5.84 14.09a6.6 6.6 0 0 1 0-4.18V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.85Z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84C6.71 7.3 9.14 5.38 12 5.38Z" />
    </svg>
  );
}
