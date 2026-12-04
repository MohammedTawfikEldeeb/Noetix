import { readJson } from '../../../infrastructure/api/api-errors';
import { authenticatedFetch } from '../../auth/services/auth.service';
import type { Entitlements, ModelCatalog } from '../types/models.types';
import { normalizeEntitlements, normalizeModelCatalog } from '../utils/model-options';
import { readTrial, type TrialInfo } from '../utils/trial';

const origin = (apiBase: string) => apiBase.trim().replace(/\/+$/, '');

/** GET /models: every active model with its lock state for the signed-in user's plan. Always fresh, since plan changes unlock models. */
export async function fetchModelCatalog(apiBase: string): Promise<ModelCatalog> {
  const response = await authenticatedFetch(origin(apiBase), '/models');
  return normalizeModelCatalog(await readJson<unknown>(response, 'Could not load AI models'));
}

/** GET /billing/entitlements: the plan, every allowance and what is left of it this period. */
export async function fetchEntitlements(apiBase: string): Promise<Entitlements | null> {
  const response = await authenticatedFetch(origin(apiBase), '/billing/entitlements');
  return normalizeEntitlements(await readJson<unknown>(response, 'Could not load your plan usage'));
}

/** GET /billing/me, read for the Pro trial only: null when none runs. */
export async function fetchTrial(apiBase: string): Promise<TrialInfo | null> {
  const response = await authenticatedFetch(origin(apiBase), '/billing/me');
  return readTrial(await readJson<unknown>(response, 'Could not load your plan'));
}
