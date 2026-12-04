import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ArrowRight, Check, Sparkles } from 'lucide-react';
import { getApiBase } from './api-base';
import { loadTrialWelcome, markTrialWelcomeSeen, type TrialWelcomeInfo } from './trial-welcome';
import './trial-welcome.css';

/** Shown once, over whichever page a new account lands on first. */
export function TrialWelcome({ session }: { session: Session }) {
  const [info, setInfo] = useState<TrialWelcomeInfo | null>(null);
  const userId = session.user.id;
  const token = session.access_token;

  useEffect(() => {
    let live = true;
    void loadTrialWelcome(token, userId, getApiBase()).then((found) => { if (live && found) setInfo(found); });
    return () => { live = false; };
    // The token refreshes during a visit; the account is what decides.
  }, [userId]);

  function close() {
    markTrialWelcomeSeen(userId);
    setInfo(null);
  }

  useEffect(() => {
    if (!info) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [info]);

  if (!info) return null;
  const days = `${info.daysLeft} ${info.daysLeft === 1 ? 'day' : 'days'}`;
  const ends = info.endsAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const perks = [
    'The advanced models, like Claude Sonnet and GPT-5.4',
    `${info.credits ? `${info.credits.toLocaleString('en-US')} premium credits` : 'Premium credits'} to use on them`,
    'More summaries and chat, unlimited highlights and notes',
  ];

  return (
    <div className="trial-modal-backdrop" onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className="trial-modal" role="dialog" aria-modal="true" aria-labelledby="trial-modal-title" aria-describedby="trial-modal-text">
        <span className="trial-modal-badge"><Sparkles size={13} aria-hidden="true"/> Pro trial · {days} left</span>
        <h2 id="trial-modal-title">Welcome! You have Pro free for {days}</h2>
        <p id="trial-modal-text">Your new account comes with a Pro trial until {ends}. No card needed: when it ends you move to the Free plan.</p>
        <ul>{perks.map((perk) => <li key={perk}><Check size={15} aria-hidden="true"/><span>{perk}</span></li>)}</ul>
        <div className="trial-modal-actions">
          <button type="button" className="button button-primary" onClick={close} autoFocus>Start exploring <ArrowRight size={15} aria-hidden="true"/></button>
          <a className="trial-modal-link" href="/account/billing" onClick={close}>See your plan</a>
        </div>
      </div>
    </div>
  );
}
