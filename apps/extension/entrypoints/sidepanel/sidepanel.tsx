import { useEffect } from 'react';
import { SignInScreen } from '../../features/auth/components/SignInScreen';
import { useAuthSession } from '../../features/auth/hooks/useAuthSession';
import { panelTabId } from '../../shared/utils/side-panel';
import { VideoPanel } from '../../features/video/components/VideoPanel';

/** Side panel root: waits for the auth session, then shows sign-in or the content workspace. */
export function SidePanel() {
  const { session, ready } = useAuthSession();
  // Tell the background which tab this panel belongs to, so it closes on navigation.
  useEffect(() => {
    void chrome.runtime.sendMessage({ type: 'NOETIX_PANEL_OPENED', tabId: panelTabId }).catch(() => undefined);
  }, []);
  if (!ready) return <main className="auth-loading"><span className="button-spinner"/><span>Loading your account…</span></main>;
  if (!session) return <SignInScreen/>;
  // Keyed by account: switching users starts from a clean panel.
  return <VideoPanel key={session.user.id} session={session}/>;
}
