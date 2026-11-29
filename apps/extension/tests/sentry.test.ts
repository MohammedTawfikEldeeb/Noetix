import { describe, expect, it } from 'vitest';
import {
  attachExtensionErrorHandlers,
  captureExtensionError,
  initExtensionSentry,
} from '../shared/observability/sentry';

describe('extension sentry observability', () => {
  it('no-ops cleanly when VITE_SENTRY_DSN is unset', () => {
    expect(initExtensionSentry('sidepanel')).toBeNull();
    expect(() => attachExtensionErrorHandlers('sidepanel')).not.toThrow();
    expect(() => captureExtensionError(new Error('test error'), { area: 'unit' })).not.toThrow();
  });
});
