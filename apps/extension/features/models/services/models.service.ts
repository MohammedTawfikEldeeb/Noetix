import { readJson } from '../../../infrastructure/api/api-errors';
import { authenticatedFetch } from '../../auth/services/auth.service';
import type { BillingOverview, ModelCatalog } from '../types/models.types';
import { normalizeBillingOverview, normalizeModelCatalog } from '../utils/model-options';

const origin = (apiBase: string) => apiBase.trim().replace(/\/+$/, '');

/** GET /models: every active model with its lock state for the signed-in user's plan. Always fresh, since plan changes unlock models. */
export async function fetchModelCatalog(apiBase: string): Promise<ModelCatalog> {
  const response = await authenticatedFetch(origin(apiBase), '/models');
  return normalizeModelCatalog(await readJson<unknown>(response, 'Could not load AI models'));
}

/** GET /billing/me: plan, credit balance and the period reset date. */
export async function fetchBillingOverview(apiBase: string): Promise<BillingOverview | null> {
  const response = await authenticatedFetch(origin(apiBase), '/billing/me');
  return normalizeBillingOverview(await readJson<unknown>(response, 'Could not load your credits'));
}
