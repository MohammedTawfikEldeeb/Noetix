import { useCallback, useEffect, useState } from 'react';
import { getModelState, loadModelState, subscribeToModelState } from '../services/model-store';
import { readSelectedModel, subscribeToSelectedModel, writeSelectedModel } from '../services/model-selection';
import type { ModelOption } from '../utils/model-options';

/**
 * What every model picker shows: the user's plan catalog and allowances (shared and cached, see
 * model-store) and the locally chosen model. Choosing costs no network call: the choice is
 * stored on this device and sent with each AI request.
 */
export function useModelPicker(apiBase: string, userId?: string) {
  const [, rerender] = useState(0);
  const [selected, setSelected] = useState('auto');
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState<{ name: string; plan?: string } | null>(null);

  useEffect(() => {
    if (!userId) return undefined;
    const unsubscribe = subscribeToModelState(userId, () => rerender((count) => count + 1));
    void loadModelState(apiBase, userId);
    return unsubscribe;
  }, [apiBase, userId]);

  // The choice is shared by every panel and survives reopening the side panel.
  useEffect(() => {
    if (!userId) return undefined;
    let active = true;
    void readSelectedModel(userId).then((model) => { if (active) setSelected(model); });
    const unsubscribe = subscribeToSelectedModel(userId, setSelected);
    return () => { active = false; unsubscribe(); };
  }, [userId]);

  /** Re-reads from the server only when the cached copy is stale (or `force`). */
  const refresh = useCallback(
    (force = false) => (userId ? loadModelState(apiBase, userId, { force }) : Promise.resolve()),
    [apiBase, userId],
  );

  const choose = useCallback(async (value: string): Promise<boolean> => {
    if (!userId) return false;
    setLocked(null);
    setError(null);
    setSelected(value);
    try {
      await writeSelectedModel(userId, value);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remember the AI model.');
      return false;
    }
  }, [userId]);

  const showLocked = useCallback((option: ModelOption) => {
    setError(null);
    setLocked({ name: option.label, plan: option.requiredPlan });
  }, []);

  const state = userId ? getModelState(userId) : null;
  return {
    catalog: state?.catalog ?? null,
    entitlements: state?.entitlements ?? null,
    failed: state?.failed ?? false,
    selected,
    error,
    locked,
    refresh,
    choose,
    showLocked,
    clearLocked: () => setLocked(null),
  };
}
