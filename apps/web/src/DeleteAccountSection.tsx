import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Trash2 } from 'lucide-react';
import { supabase } from './supabase';
import { rememberPendingDeletion, requestAccountDeletion, resumePendingDeletion, RETURN_PATH } from './delete-account';

type Stage = 'idle' | 'confirm' | 'sign-in-again';

export function DeleteAccountSection({ session, apiBase }: { session: Session; apiBase: string }) {
  const [stage, setStage] = useState<Stage>('idle');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const email = session.user.email ?? 'this account';

  // Back from signing in again: reopen the confirmation. Nothing is deleted without a new click.
  useEffect(() => {
    const resume = resumePendingDeletion(window.location.search, session.user.id);
    if (resume === 'none') return;
    window.history.replaceState(null, '', '/account/preferences#delete-account');
    if (resume === 'confirm') {
      setStage('confirm');
      setNotice('You’re signed in again. Confirm below to delete your account.');
    } else setError('You signed in with a different account, so nothing was deleted.');
    // The page is still loading its settings; wait a moment before scrolling to this section.
    window.setTimeout(() => document.getElementById('delete-account')?.scrollIntoView({ block: 'center' }), 300);
  }, [session.user.id]);

  async function confirmDeletion() {
    if (typed !== 'DELETE' || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (await requestAccountDeletion(session.access_token, apiBase) === 'sign-in-again') {
        setStage('sign-in-again');
        return;
      }
      // The copies of the user's PDF files kept in this browser go too.
      try { window.indexedDB.deleteDatabase('noetix-web-pdfs'); } catch { /* Storage is unavailable: nothing was kept. */ }
      await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
      window.alert('Your Noetix account was deleted.');
      window.location.replace('/');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'We could not delete your account. Try again in a minute.');
    } finally {
      setBusy(false);
    }
  }

  async function signInAgain() {
    setBusy(true);
    setError('');
    rememberPendingDeletion(session.user.id);
    const { error: failed } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}${RETURN_PATH}`, queryParams: { prompt: 'select_account' } },
    });
    if (failed) {
      setError(failed.message);
      setBusy(false);
    }
  }

  function cancel() {
    setStage('idle');
    setTyped('');
    setError('');
    setNotice('');
  }

  return (
    <section id="delete-account" className="pref-section">
      <div className="pref-panel pref-danger">
        <div className="pref-danger-head">
          <div>
            <h3>Delete account</h3>
            <p>Permanently removes your account and everything saved in it.</p>
          </div>
          {stage === 'idle' && (
            <button type="button" className="pref-btn-disconnect" onClick={() => setStage('confirm')}>
              <Trash2 size={13} /> Delete account
            </button>
          )}
        </div>

        {stage !== 'idle' && (
          <div className="pref-danger-body">
            <p>This deletes <strong>{email}</strong> and cannot be undone:</p>
            <ul>
              <li>Your library: summaries, transcripts, notes, highlights and chats.</li>
              <li>PDF files saved to the cloud, and the PDF copies kept in this browser.</li>
              <li>Your Notion connection. Pages already exported to Notion or Obsidian stay where they are.</li>
              <li>A paid subscription is cancelled, and any time left on it is lost.</li>
              <li>Signing up again doesn’t reset the free allowance: we keep a scrambled form of your email and how much you used, until that allowance would have reset (a month at most).</li>
            </ul>
            {notice && <p className="pref-danger-notice" role="status">{notice}</p>}
            {stage === 'confirm' ? (
              <>
                <label className="pref-danger-field">
                  <span>Type <strong>DELETE</strong> to confirm</span>
                  <input value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" spellCheck={false} disabled={busy} />
                </label>
                <div className="pref-danger-actions">
                  <button type="button" className="pref-btn-danger" disabled={typed !== 'DELETE' || busy} onClick={() => void confirmDeletion()}>
                    {busy ? 'Deleting…' : 'Delete my account'}
                  </button>
                  <button type="button" className="pref-btn-ghost" disabled={busy} onClick={cancel}>Cancel</button>
                </div>
              </>
            ) : (
              <>
                <p className="pref-danger-notice" role="status">For your security, sign in with Google again, then confirm. Nothing has been deleted yet.</p>
                <div className="pref-danger-actions">
                  <button type="button" className="pref-btn-danger" disabled={busy} onClick={() => void signInAgain()}>Sign in again</button>
                  <button type="button" className="pref-btn-ghost" disabled={busy} onClick={cancel}>Cancel</button>
                </div>
              </>
            )}
          </div>
        )}
        {error && <p className="pref-danger-error" role="alert">{error}</p>}
      </div>
    </section>
  );
}
