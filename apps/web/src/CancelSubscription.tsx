import { useState } from 'react';
import { cancelSubscription } from './cancel-subscription';

export function CancelSubscription({ token, apiBase, planName, endsOn, onCancelled }: {
  token: string; apiBase: string; planName: string; endsOn: string; onCancelled: () => void;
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
    return (
      <div className="billing-cancel">
        <div className="billing-cancel-copy">
          <strong>Auto-renewal is on</strong>
          <span>Cancelling only stops the automatic renewal. Your {planName} plan stays active until {endsOn}.</span>
        </div>
        <button type="button" className="billing-cancel-button" onClick={() => setConfirming(true)}>Cancel auto-renewal</button>
      </div>
    );
  }
  return (
    <div className="billing-cancel is-confirming" role="group" aria-label="Cancel auto-renewal">
      <div className="billing-cancel-copy">
        <strong>Cancel auto-renewal?</strong>
        <span>You keep everything in your {planName} plan until {endsOn}. You won’t be charged again, and after that date your account moves to Free.</span>
      </div>
      <div className="billing-cancel-actions">
        <button type="button" className="billing-cancel-confirm" disabled={busy} onClick={() => void confirm()}>{busy ? 'Cancelling…' : 'Yes, cancel auto-renewal'}</button>
        <button type="button" className="billing-cancel-button" disabled={busy} onClick={() => { setConfirming(false); setError(''); }}>Keep auto-renewal</button>
      </div>
      {error && <p className="billing-cancel-error" role="alert">{error}</p>}
    </div>
  );
}
