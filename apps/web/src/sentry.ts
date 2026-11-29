import * as Sentry from '@sentry/react';

let initialized = false;

/** Initialize Sentry React SDK only in production builds when `VITE_SENTRY_DSN` is configured. */
export function initSentry(): void {
  if (!import.meta.env.PROD) return;
  const dsn = (import.meta.env.VITE_SENTRY_DSN as string | undefined)?.trim();
  if (!dsn || initialized) return;
  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
    },
  });
  initialized = true;
}

/** Associate web error reports with the signed-in Supabase user UUID (no PII). */
export function setSentryUser(userId: string | null): void {
  if (!initialized) return;
  Sentry.setUser(userId ? { id: userId } : null);
}

export const SentryErrorBoundary = Sentry.ErrorBoundary;
