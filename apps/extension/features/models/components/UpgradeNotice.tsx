import { ExternalLink, LogIn } from 'lucide-react';
import { noetixWebBase, openSignIn } from '../../auth/services/web-app';
import { errorAction } from '../utils/error-action';

/**
 * Call to action next to an error: a plans or usage link for plan and allowance refusals, or a
 * sign-in button when a signed-out user hit the guest limit. Renders nothing for any other
 * error, so callers can place it beside their ordinary error text.
 */
export function UpgradeNotice({ error, signedIn = true }: { error: unknown; signedIn?: boolean }) {
  const action = errorAction(error, signedIn);
  if (!action) return null;
  if (action.kind === 'signin') {
    return (
      <button type="button" className="upgrade-notice-link" onClick={() => void openSignIn()}>
        <LogIn size={12} aria-hidden="true" />
        <span>{action.label}</span>
      </button>
    );
  }
  return (
    <a className="upgrade-notice-link" href={`${noetixWebBase}${action.path}`} target="_blank" rel="noreferrer">
      <span>{action.label}</span>
      <ExternalLink size={12} aria-hidden="true" />
    </a>
  );
}
