import { CloudUpload, Loader2 } from 'lucide-react';

/**
 * Says what saving a PDF to the cloud does, next to the button that does it. `included` is
 * whether the plan has cloud storage; when it could not be read, the button is offered and
 * the server decides.
 */
export function CloudSyncNotice({ included, busy, error, onSave }: { included: boolean; busy: boolean; error?: string; onSave: () => void }) {
  return (
    <div className="lib-pdf-local-banner">
      <p>
        <strong>This PDF file is only in this browser.</strong>{' '}
        Clearing this site’s data removes it, so keep your own copy.{' '}
        {included
          ? 'Save it to the cloud to open it on your other devices. Your summary, notes and highlights are already saved to your account.'
          : 'Your summary, notes and highlights are saved to your account. Opening the file itself on your other devices needs cloud storage, included in paid plans.'}
      </p>
      {included ? (
        <button type="button" className="button button-light lib-btn-sm" disabled={busy} onClick={onSave}>
          {busy ? <Loader2 size={13} className="spin" /> : <CloudUpload size={13} />}
          <span>{busy ? 'Saving…' : 'Save to cloud'}</span>
        </button>
      ) : (
        <a className="button button-light lib-btn-sm" href="/pricing"><span>See plans</span></a>
      )}
      {error && <div className="inline-error" role="alert" style={{ width: '100%' }}>{error}</div>}
    </div>
  );
}
