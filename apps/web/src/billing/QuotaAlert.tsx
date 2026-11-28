import { useEffect, type CSSProperties } from 'react';
import { ArrowUpRight, Calendar, Sparkles, X } from 'lucide-react';
import { buildUpgradeCopy, isBillingError } from './billing-errors';
import './billing-alerts.css';

const MAX_LINES = 8;

/**
 * Organized inline callout shown inside Library / Web PDF Reader when a quota or plan limit is hit.
 * Renders nothing for non-billing errors.
 */
export function QuotaAlert({ error, onDismiss }: { error: unknown; onDismiss?: () => void }) {
  if (!isBillingError(error)) return null;
  const copy = buildUpgradeCopy(error);
  const pct = copy.usage && copy.usage.limit > 0
    ? Math.min(100, Math.round((copy.usage.used / copy.usage.limit) * 100))
    : 0;

  return (
    <aside className="nx-quota-alert" role="alert">
      <div className="nx-quota-alert-head">
        <span className="nx-quota-badge"><Sparkles size={13} /> Plan limit</span>
        {copy.resetText && (
          <span className="nx-quota-reset">
            <Calendar size={12} />
            {copy.resetText}
          </span>
        )}
        {onDismiss && (
          <button type="button" className="nx-quota-dismiss" onClick={onDismiss} aria-label="Dismiss notice">
            <X size={14} />
          </button>
        )}
      </div>

      <h3>{copy.title}</h3>
      <p>{copy.detail}</p>

      {copy.usage && (
        <div className="nx-quota-meter">
          <div className="nx-quota-meter-row">
            <span>{copy.usage.label} ({copy.usage.periodText})</span>
            <strong>{copy.usage.used.toLocaleString()} / {copy.usage.limit.toLocaleString()}</strong>
          </div>
          <div className="nx-quota-bar" aria-hidden="true">
            <span style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}

      <div className="nx-quota-actions">
        {copy.actions.map((action) => (
          <a
            key={`${action.label}-${action.href}`}
            href={action.href}
            className={action.primary ? 'button button-primary nx-quota-cta' : 'button button-light nx-quota-cta'}
          >
            <span>{action.label}</span>
            <ArrowUpRight size={14} />
          </a>
        ))}
      </div>
      {copy.note && <small className="nx-quota-note">{copy.note}</small>}
    </aside>
  );
}

/**
 * Centered editorial modal when a user hits a quota or plan limit during an action.
 */
export function UpgradeModal({ error, onClose }: { error: unknown; onClose: () => void }) {
  const open = isBillingError(error);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const copy = buildUpgradeCopy(error);
  const limit = copy.usage?.limit ?? 0;
  const lines = limit > 0 ? Math.min(limit, MAX_LINES) : 3;

  return (
    <div
      className="nx-upgrade-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="nx-upgrade-modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="nx-upgrade-title"
        aria-describedby="nx-upgrade-desc"
      >
        <div className="nx-upgrade-page" aria-hidden="true">
          {copy.usage && (
            <div className="nx-upgrade-page-head">
              <span>{copy.usage.label}, {copy.usage.periodText}</span>
              <b>{copy.usage.used.toLocaleString()}/{copy.usage.limit.toLocaleString()}</b>
            </div>
          )}
          {Array.from({ length: lines }, (_, index) => (
            <i key={index} className="nx-upgrade-line is-marked" style={{ '--line': index } as CSSProperties} />
          ))}
          <i className="nx-upgrade-line is-next"><span>your next one</span></i>
        </div>

        <div className="nx-upgrade-body">
          <h2 id="nx-upgrade-title">{copy.title}</h2>
          <p id="nx-upgrade-desc">{copy.detail}</p>
          <div className="nx-upgrade-actions">
            {copy.actions.map((action) => (
              <a
                key={`${action.label}-${action.href}`}
                href={action.href}
                className={`nx-upgrade-cta${action.primary ? '' : ' is-secondary'}`}
                onClick={onClose}
              >
                <span>{action.label}</span>
                <ArrowUpRight size={14} />
              </a>
            ))}
            <button type="button" className="nx-upgrade-later" onClick={onClose}>Not now</button>
          </div>
          {copy.note && <p className="nx-upgrade-note">{copy.note}</p>}
        </div>
      </div>
    </div>
  );
}
