import { ExternalLink } from 'lucide-react';
import { noetixWebBase } from '../../auth/services/web-app';
import { errorAction } from '../utils/error-action';

/**
 * Call to action next to an error: a plans or usage link for plan and allowance refusals.
 * Renders nothing for any other error, so callers can place it beside their ordinary error text.
 */
export function UpgradeNotice({ error }: { error: unknown }) {
  const action = errorAction(error);
  if (!action) return null;
  return (
    <a className="upgrade-notice-link" href={`${noetixWebBase}${action.path}`} target="_blank" rel="noreferrer">
      <span>{action.label}</span>
      <ExternalLink size={12} aria-hidden="true" />
    </a>
  );
}
