import { useEffect } from 'react';
import { SignInScreen } from '../../features/auth/components/SignInScreen';
import { useAuthSession } from '../../features/auth/hooks/useAuthSession';
import { VideoPanel } from '../../features/video/components/VideoPanel';
import { TrialWelcome } from '../../features/models/components/TrialWelcome';

/** Side panel root: waits for the auth session, then shows sign-in or the content workspace. */
export function SidePanel() {
  const { session, ready } = useAuthSession();
  // Tell the background which tab this panel belongs to, so it closes on navigation.
  useEffect(() => {
    void chrome.runtime.sendMessage({ type: 'NOETIX_PANEL_OPENED' }).catch(() => undefined);
  }, []);
  if (!ready) return <main className="auth-loading"><span className="button-spinner"/><span>Loading your account…</span></main>;
  if (!session) return <SignInScreen/>;
  // Keyed by account: switching users starts from a clean panel.
  return <>
    <VideoPanel key={session.user.id} session={session}/>
    <TrialWelcome key={`trial-${session.user.id}`} userId={session.user.id}/>
  </>;
}
