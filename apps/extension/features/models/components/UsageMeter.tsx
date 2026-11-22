import { ExternalLink } from 'lucide-react';
import { noetixWebBase } from '../../auth/services/web-app';
import type { Entitlements } from '../types/models.types';
import { quotaHealth, quotaPercent, quotaValueText, resetLabel } from '../utils/model-options';

/**
 * What is left of each allowance this period, with a link to plans when one is running out.
 *
 * Every label, number and cap comes from the entitlements endpoint, so the extension never
 * states a limit the backend is not actually enforcing.
 */
export function UsageMeter({ entitlements, canUpgrade }: { entitlements: Entitlements; canUpgrade: boolean }) {
  const rows = entitlements.quotas.filter((quota) => quota.included);
  if (!rows.length) return null;
  const tightest = rows.reduce<'ok' | 'low' | 'empty'>((worst, quota) => {
    const health = quotaHealth(quota);
    if (health === 'empty' || worst === 'empty') return 'empty';
    return health === 'low' || worst === 'low' ? 'low' : 'ok';
  }, 'ok');
  const resets = rows.map((quota) => resetLabel(quota)).find(Boolean);

  return (
    <div className={`usage-meter is-${tightest}`}>
      {rows.map((quota) => (
        <div key={quota.key} className={`usage-row is-${quotaHealth(quota)}`}>
          <div className="usage-row-head">
            <span className="usage-row-label">{quota.label}</span>
            <span className="usage-row-value">{quotaValueText(quota)}</span>
          </div>
          {!quota.unlimited && (
            <div
              className="usage-row-bar"
              role="progressbar"
              aria-label={`${quota.label} used`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={quotaPercent(quota)}
            >
              <span style={{ width: `${quotaPercent(quota)}%` }} />
            </div>
          )}
        </div>
      ))}
      {resets && <p className="usage-meter-note">Resets {resets}</p>}
      {(canUpgrade || tightest !== 'ok') && (
        <a className="usage-meter-link" href={`${noetixWebBase}/pricing`} target="_blank" rel="noreferrer">
          <span>{tightest === 'ok' ? 'Upgrade for more of everything' : 'Get more on a higher plan'}</span>
          <ExternalLink size={11} aria-hidden="true" />
        </a>
      )}
    </div>
  );
}
