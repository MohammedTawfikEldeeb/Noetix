import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ArrowRight, Check, Sparkles } from 'lucide-react';
import { getApiBase } from './api-base';
import { loadTrialWelcome, markTrialWelcomeSeen, type TrialWelcomeInfo } from './trial-welcome';
import './trial-welcome.css';

const count = (value: number) => value.toLocaleString('en-US');

/** The trial has its own, smaller limits than Pro, so the welcome names them. */
function trialCopy(info: TrialWelcomeInfo) {
  const { credits, summaries, chats, noteDrafts, transcripts } = info;
  const known = summaries && chats && noteDrafts && transcripts;
  return {
    days: `${info.daysLeft} ${info.daysLeft === 1 ? 'day' : 'days'}`,
    ends: info.endsAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    perks: [
      `${credits ? `${count(credits)} premium credits` : 'Some premium credits'} for the advanced models, like Claude Sonnet and GPT-5.4`,
      ...(known
        ? [`${count(summaries)} summaries and ${count(chats)} chat messages`, `${count(noteDrafts)} AI note drafts and ${count(transcripts)} video transcripts`]
        : ['A limited number of summaries, chat messages, note drafts and transcripts']),
      'Unlimited highlights, notes and exports',
    ],
  };
}

function Perks({ perks }: { perks: string[] }) {
  return (
    <>
      <p className="trial-limits-lead">The trial has its own limits, smaller than the paid Pro plan. In total it includes:</p>
      <ul>{perks.map((perk) => <li key={perk}><Check size={15} aria-hidden="true"/><span>{perk}</span></li>)}</ul>
    </>
  );
}

/**
 * The same news inside the sign-in card, for someone who came from the extension: that tab
 * closes as soon as the extension is connected, so it is connected once they press Continue.
 */
export function TrialHandoffCard({ info, onContinue }: { info: TrialWelcomeInfo; onContinue: () => void }) {
  const { days, ends, perks } = trialCopy(info);
  return (
    <div className="trial-handoff">
      <span className="trial-modal-badge"><Sparkles size={13} aria-hidden="true"/> Pro trial · {days} left</span>
      <h1>Try Pro free for {days}</h1>
      <p>Your new account comes with a Pro trial until {ends}. No card needed: when it ends you move to the Free plan.</p>
      <Perks perks={perks}/>
      <button type="button" className="button button-primary full-button" onClick={onContinue} autoFocus>Continue <ArrowRight size={15} aria-hidden="true"/></button>
    </div>
  );
}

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
  const { days, ends, perks } = trialCopy(info);

  return (
    <div className="trial-modal-backdrop" onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className="trial-modal" role="dialog" aria-modal="true" aria-labelledby="trial-modal-title" aria-describedby="trial-modal-text">
        <span className="trial-modal-badge"><Sparkles size={13} aria-hidden="true"/> Pro trial · {days} left</span>
        <h2 id="trial-modal-title">Welcome! Try Pro free for {days}</h2>
        <p id="trial-modal-text">Your new account comes with a Pro trial until {ends}. No card needed: when it ends you move to the Free plan.</p>
        <Perks perks={perks}/>
        <div className="trial-modal-actions">
          <button type="button" className="button button-primary" onClick={close} autoFocus>Start exploring <ArrowRight size={15} aria-hidden="true"/></button>
          <a className="trial-modal-link" href="/account/billing" onClick={close}>See your plan</a>
        </div>
      </div>
    </div>
  );
}
