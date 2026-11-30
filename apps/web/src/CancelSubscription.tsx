import { useState } from 'react';
import { cancelSubscription } from './cancel-subscription';

export function CancelSubscription({ token, apiBase, endsOn, onCancelled }: {
  token: string; apiBase: string; endsOn: string; onCancelled: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await cancelSubscription(token, apiBase);
      onCancelled();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'We could not cancel your subscription. Try again in a minute.');
      setBusy(false);
    }
  }

  if (!confirming) {
    return <p><button type="button" className="billing-cancel-link" onClick={() => setConfirming(true)}>Cancel subscription</button></p>;
  }
  return (
    <div className="billing-cancel">
      <p>You won’t be charged again. Your plan stays active until {endsOn}, then your account moves to Free.</p>
      <div className="billing-cancel-actions">
        <button type="button" className="billing-cancel-confirm" disabled={busy} onClick={() => void confirm()}>{busy ? 'Cancelling…' : 'Cancel subscription'}</button>
        <button type="button" className="billing-cancel-keep" disabled={busy} onClick={() => { setConfirming(false); setError(''); }}>Keep my plan</button>
      </div>
      {error && <p className="billing-cancel-error" role="alert">{error}</p>}
    </div>
  );
}
