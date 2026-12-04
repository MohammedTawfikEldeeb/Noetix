import { useEffect, useState } from 'react';
import { ArrowUpRight, Sparkles } from 'lucide-react';
import { getApiBase } from '../../auth/services/auth.service';
import { noetixWebBase } from '../../auth/services/web-app';
import { chromeStorage } from '../../../infrastructure/storage/chrome-storage';
import { fetchEntitlements, fetchTrial } from '../services/models.service';
import { daysText, trialWelcomeKey, type TrialInfo } from '../utils/trial';

/**
 * Says once per account, the first time the panel opens on the Pro trial, what the trial gives
 * and when it ends. Shows nothing if no trial runs, it was seen before, or anything fails.
 */
export function TrialWelcome({ userId }: { userId: string }) {
  const [trial, setTrial] = useState<TrialInfo | null>(null);
  const [credits, setCredits] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    const key = trialWelcomeKey(userId);
    void (async () => {
      const seen = await chromeStorage.get<Record<string, unknown>>(key);
      if (seen[key]) return;
      const apiBase = await getApiBase();
      const found = await fetchTrial(apiBase);
      if (!live || !found) return;
      const premium = (await fetchEntitlements(apiBase).catch(() => null))?.quotas.find((quota) => quota.key === 'premium_credits');
      if (!live) return;
      setCredits(typeof premium?.limit === 'number' && premium.limit > 0 ? premium.limit : null);
      setTrial(found);
    })().catch(() => undefined);
    return () => { live = false; };
  }, [userId]);

  useEffect(() => {
    if (!trial) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  if (!trial) return null;
  function close() {
    setTrial(null);
    void chromeStorage.set({ [trialWelcomeKey(userId)]: new Date().toISOString() }).catch(() => undefined);
  }
  const ends = trial.endsAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  return (
    <div className="upgrade-dialog-backdrop" onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className="upgrade-dialog trial-welcome" role="dialog" aria-modal="true" aria-labelledby="trial-welcome-title" aria-describedby="trial-welcome-message">
        <div className="trial-welcome-head" aria-hidden="true">
          <span className="trial-welcome-badge"><Sparkles size={13}/> Pro trial</span>
          <b>{daysText(trial.daysLeft)} left</b>
        </div>
        <div className="upgrade-dialog-body">
          <h2 id="trial-welcome-title">You have Pro free for {daysText(trial.daysLeft)}</h2>
          <p id="trial-welcome-message">Your new account comes with a Pro trial until {ends}. No card needed: when it ends you move to the Free plan.</p>
          <ul className="trial-welcome-list">
            <li>The advanced models, like Claude Sonnet and GPT-5.4</li>
            <li>{credits ? `${credits.toLocaleString('en-US')} premium credits` : 'Premium credits'} to use on them</li>
            <li>More summaries and chat, unlimited highlights and notes</li>
          </ul>
          <div className="upgrade-dialog-actions">
            <button type="button" className="upgrade-dialog-cta" onClick={close} autoFocus>Start exploring</button>
            <a className="upgrade-dialog-cta is-secondary" href={`${noetixWebBase}/pricing`} target="_blank" rel="noreferrer" onClick={close}>
              <span>See plans</span>
              <ArrowUpRight size={14} aria-hidden="true"/>
            </a>
          </div>
          <p className="upgrade-dialog-note">Pick an advanced model under Settings › AI Model.</p>
        </div>
      </div>
    </div>
  );
}
