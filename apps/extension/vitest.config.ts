import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@noetix/slides': fileURLToPath(new URL('../../packages/slides/src', import.meta.url)) } },
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://noetix-test.supabase.co'),
    'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify('sb_publishable_test_only'),
    'import.meta.env.VITE_NOETIX_API_BASE': JSON.stringify('https://api.noetix-test.example/api/v1'),
    // Never report test errors to the real Sentry project configured in .env.
    'import.meta.env.VITE_SENTRY_DSN': JSON.stringify(''),
  },
  test: { environment: 'node', setupFiles: ['./tests/setup.ts'] },
});
