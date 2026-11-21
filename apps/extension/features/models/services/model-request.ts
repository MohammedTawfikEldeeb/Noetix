import { supabase } from '../../auth/services/auth.service';
import { getModelState } from './model-store';
import { readSelectedModel } from './model-selection';

export const MODEL_HEADER = 'X-Noetix-Model';

/**
 * Adds the user's chosen model to an AI request. "Auto", no sign-in, or a choice the cached
 * catalog already says is locked sends nothing, so the backend uses the plan default. The
 * backend still validates whatever arrives.
 */
export async function withSelectedModel(init: RequestInit = {}): Promise<RequestInit> {
  const { data: { session } } = await supabase.auth.getSession();
  const userId = session?.user?.id;
  if (!userId) return init;
  const model = await readSelectedModel(userId);
  if (model === 'auto') return init;
  const known = getModelState(userId).catalog?.models.find((entry) => entry.id === model);
  if (known?.locked) return init;
  const headers = new Headers(init.headers);
  headers.set(MODEL_HEADER, model);
  return { ...init, headers };
}
