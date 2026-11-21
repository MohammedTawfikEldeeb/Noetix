import { ExternalLink } from 'lucide-react';
import { noetixWebBase } from '../../auth/services/web-app';
import type { BillingOverview } from '../types/models.types';
import { creditHealth, creditPercent, formatCredits } from '../utils/model-options';

const resetDate = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

/** Remaining credits for this period, with the reset date and a link to plans when it is running low. */
export function CreditMeter({ billing, canUpgrade }: { billing: BillingOverview; canUpgrade: boolean }) {
  const { balance, monthly_allowance: allowance } = billing.credits;
  const health = creditHealth(balance, allowance);
  const resets = resetDate(billing.period_end);
  return (
    <div className={`credit-meter is-${health}`}>
      <div className="credit-meter-row">
        <span className="credit-meter-balance">{formatCredits(balance)} credits left</span>
        {resets && <span className="credit-meter-reset">{billing.cancel_at_period_end ? 'Ends' : 'Resets'} {resets}</span>}
      </div>
      <div
        className="credit-meter-bar"
        role="progressbar"
        aria-label="Credits remaining"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={creditPercent(balance, allowance)}
      >
        <span style={{ width: `${creditPercent(balance, allowance)}%` }} />
      </div>
      {billing.premium && (
        <p className="credit-meter-note">Premium models: {formatCredits(billing.premium.used)} of {formatCredits(billing.premium.cap)} used</p>
      )}
      {(canUpgrade || health !== 'ok') && (
        <a className="credit-meter-link" href={`${noetixWebBase}/pricing`} target="_blank" rel="noreferrer">
          <span>{health === 'ok' ? 'Upgrade for more models and credits' : 'Get more credits'}</span>
          <ExternalLink size={11} aria-hidden="true" />
        </a>
      )}
    </div>
  );
}
