import { supabase } from './supabase';

/**
 * Signs this tab out once its session has been ended elsewhere, such as by signing out in the
 * extension. The stored token stays readable until it expires, so ask the auth server on load
 * and whenever the tab comes back into view. Only a definite refusal signs out: being offline
 * or a server error leaves the session alone. Returns the cleanup function.
 */
export function watchForRemoteSignOut(): () => void {
  let checking = false;
  const check = async () => {
    if (checking || document.visibilityState !== 'visible') return;
    checking = true;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { error } = await supabase.auth.getUser();
      if (error && (error.status === 401 || error.status === 403 || error.name === 'AuthSessionMissingError')) {
        await supabase.auth.signOut({ scope: 'local' });
      }
    } catch { /* Try again next time the tab is shown. */ }
    finally { checking = false; }
  };
  const onShown = () => void check();
  onShown();
  document.addEventListener('visibilitychange', onShown);
  window.addEventListener('focus', onShown);
  return () => {
    document.removeEventListener('visibilitychange', onShown);
    window.removeEventListener('focus', onShown);
  };
}
