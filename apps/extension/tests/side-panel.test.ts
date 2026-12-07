import { afterEach, describe, expect, it, vi } from 'vitest';

const load = async (search: string) => {
  vi.resetModules();
  vi.stubGlobal('location', { search });
  return import('../shared/utils/side-panel');
};

describe('per-tab side panel', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps events of other tabs out of a panel bound to its tab', async () => {
    const { panelTabId, isForThisPanel } = await load('?tabId=7');
    expect(panelTabId).toBe(7);
    expect(isForThisPanel(7)).toBe(true);
    expect(isForThisPanel(8)).toBe(false);
    expect(isForThisPanel(undefined)).toBe(true);
  });

  it('is unbound outside a side panel', async () => {
    const { panelTabId, isForThisPanel } = await load('');
    expect(panelTabId).toBeUndefined();
    expect(isForThisPanel(8)).toBe(true);
  });

  it('opens the tab its own panel inside the same user gesture', async () => {
    const calls: unknown[] = [];
    const { openSidePanel } = await load('');
    vi.stubGlobal('chrome', {
      sidePanel: {
        setOptions: (options: unknown) => { calls.push(options); return Promise.resolve(); },
        open: (options: unknown) => { calls.push(options); return Promise.resolve(); },
      },
      storage: { session: { set: (value: unknown) => { calls.push(value); return Promise.resolve(); } } },
    });
    void openSidePanel(5, 'https://example.com/a');
    expect(calls).toEqual([
      { tabId: 5, path: 'sidepanel.html?tabId=5', enabled: true },
      { tabId: 5 },
      { 'noetixPanel:5': 'https://example.com/a' },
    ]);
  });
});
