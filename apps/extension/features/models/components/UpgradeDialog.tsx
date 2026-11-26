import { useEffect, useState, type CSSProperties } from 'react';
import { ArrowUpRight, LogIn } from 'lucide-react';
import { ApiRequestError, billingErrorCode, isSignInRequired } from '../../../infrastructure/api/api-errors';
import { noetixWebBase, openSignIn } from '../../auth/services/web-app';
import { errorMessage } from '../../../shared/utils/guards';
import { upgradeCopy } from '../utils/upgrade-copy';

const PERIODS: Record<string, string> = { day: 'a day', week: 'every 7 days', month: 'a month' };
/** Above this, one line per use stops being countable. */
const MAX_LINES = 8;

/**
 * Centered prompt shown as soon as a request is refused because of the plan (used-up allowance,
 * or a model or feature the plan lacks). A used-up allowance is drawn as a page: one highlighted
 * line per use, then the line the user cannot reach yet. Renders nothing for any other error.
 * Dismissal is remembered per error object, so the next refused request opens it again.
 */
export function UpgradeDialog({ error }: { error: unknown }) {
  const [dismissed, setDismissed] = useState<unknown>(null);
  const code = billingErrorCode(error);
  const guest = isSignInRequired(error);
  const open = (Boolean(code) || guest) && error !== dismissed;

  useEffect(() => {
    if (!open) return;
    // Captured first, so Escape closes only this popup and not a dialog underneath it.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setDismissed(error);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, error]);

  if (!open) return null;
  const close = () => setDismissed(error);
  if (guest) {
    return (
      <div className="upgrade-dialog-backdrop" onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
        <div className="upgrade-dialog" role="alertdialog" aria-modal="true" aria-labelledby="upgrade-dialog-title" aria-describedby="upgrade-dialog-message">
          <div className="upgrade-page" aria-hidden="true">
            <i className="upgrade-page-line is-marked" style={{ '--line': 0 } as CSSProperties} />
            <i className="upgrade-page-line is-next"><span>sign in to continue</span></i>
          </div>
          <div className="upgrade-dialog-body">
            <h2 id="upgrade-dialog-title">Sign in to keep going</h2>
            <p id="upgrade-dialog-message">{errorMessage(error, 'You’ve used your free try. Sign in to keep using Noetix; it’s free.')}</p>
            <div className="upgrade-dialog-actions">
              <button type="button" className="upgrade-dialog-cta" onClick={() => { close(); void openSignIn(); }} autoFocus>
                <LogIn size={14} aria-hidden="true" />
                <span>Sign in free</span>
              </button>
              <button type="button" className="upgrade-dialog-later" onClick={close}>Not now</button>
            </div>
          </div>
        </div>
      </div>
    );
  }
  const quota = error instanceof ApiRequestError ? error.quota : undefined;
  const limit = quota?.limit ?? 0;
  const lines = limit > 0 ? Math.min(limit, MAX_LINES) : 3;
  const noun = quota?.label ?? 'uses';
  const period = PERIODS[quota?.period ?? ''];
  const copy = upgradeCopy(code === 'plan_limit_reached' ? quota : undefined, errorMessage(error, 'Upgrade your plan to keep going.'));

  return (
    <div className="upgrade-dialog-backdrop" onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className="upgrade-dialog" role="alertdialog" aria-modal="true" aria-labelledby="upgrade-dialog-title" aria-describedby="upgrade-dialog-message">
        <div className="upgrade-page" aria-hidden="true">
          {limit > 0 && (
            <div className="upgrade-page-head">
              <span>{noun}{period ? `, ${period}` : ''}</span>
              <b>{limit.toLocaleString()}/{limit.toLocaleString()}</b>
            </div>
          )}
          {Array.from({ length: lines }, (_, index) => (
            <i key={index} className="upgrade-page-line is-marked" style={{ '--line': index } as CSSProperties} />
          ))}
          <i className="upgrade-page-line is-next"><span>your next one</span></i>
        </div>
        <div className="upgrade-dialog-body">
          <h2 id="upgrade-dialog-title">{copy.title}</h2>
          <p id="upgrade-dialog-message">{copy.detail}</p>
          <div className="upgrade-dialog-actions">
            {copy.actions.map((action, index) => (
              <a key={action.path} className={`upgrade-dialog-cta${index ? ' is-secondary' : ''}`} href={`${noetixWebBase}${action.path}`} target="_blank" rel="noreferrer" onClick={close} autoFocus={index === 0}>
                <span>{action.label}</span>
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            ))}
            <button type="button" className="upgrade-dialog-later" onClick={close}>Not now</button>
          </div>
          {copy.note && <p className="upgrade-dialog-note">{copy.note}</p>}
        </div>
      </div>
    </div>
  );
}
