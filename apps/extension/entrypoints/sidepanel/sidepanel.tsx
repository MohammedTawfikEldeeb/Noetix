import { useAuthSession } from '../../features/auth/hooks/useAuthSession';
import { VideoPanel } from '../../features/video/components/VideoPanel';

/** Side panel root: waits for the auth session, then shows the content workspace. */
export function SidePanel() {
  const { session, ready } = useAuthSession();
  if (!ready) return <main className="auth-loading"><span className="button-spinner"/><span>Loading your account…</span></main>;
  return <VideoPanel session={session}/>;
}
