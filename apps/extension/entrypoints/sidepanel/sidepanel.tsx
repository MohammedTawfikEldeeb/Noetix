import { useEffect } from 'react';
import { SignInScreen } from '../../features/auth/components/SignInScreen';
import { useAuthSession } from '../../features/auth/hooks/useAuthSession';
import { WelcomeGift } from '../../features/credits/components/Credits';
import { VideoPanel } from '../../features/video/components/VideoPanel';
import { t } from '../../shared/i18n';
import { Stage, Toaster } from '../../shared/ui/ui';
import { panelTabId } from '../../shared/utils/side-panel';

/** Side panel root: waits for the auth session, then shows sign-in or the content workspace. */
export function SidePanel() {
  const { session, ready } = useAuthSession();

  // Tell the background which tab this panel belongs to, so it closes on navigation.
  useEffect(() => {
    void chrome.runtime.sendMessage({ type: 'NOETIX_PANEL_OPENED', tabId: panelTabId }).catch(() => undefined);
  }, []);

  return (
    <>
      {!ready ? (
        <main className="ext-sidepanel" style={{ justifyContent: 'center', alignItems: 'center' }}>
          <Stage text={t('Loading your account…')} />
        </main>
      ) : !session ? (
        <SignInScreen />
      ) : (
        <>
          <VideoPanel key={session.user.id} session={session} />
          <WelcomeGift />
        </>
      )}
      <Toaster />
    </>
  );
}
