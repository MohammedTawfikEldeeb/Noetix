import posthog from 'posthog-js';
import { redactProperties } from './analytics-redact';

let initialized = false;

/** Initialize PostHog for web traffic and funnels when `VITE_POSTHOG_KEY` is configured. */
export function initAnalytics(): void {
  const key = (import.meta.env.VITE_POSTHOG_KEY as string | undefined)?.trim();
  if (!key || initialized) return;
  const host = (import.meta.env.VITE_POSTHOG_HOST as string | undefined)?.trim() || 'https://eu.i.posthog.com';
  posthog.init(key, {
    api_host: host,
    capture_pageview: false,
    capture_pageleave: true,
    person_profiles: 'identified_only',
    // Only the page views and named events this file sends: clicks would carry the titles of
    // library items, and recordings would carry their text. See the privacy policy.
    autocapture: false,
    disable_session_recording: true,
    capture_heatmaps: false,
    before_send: (event) => (event ? { ...event, properties: redactProperties(event.properties) } : event),
  });
  initialized = true;
}

/** Capture an SPA route pageview. */
export function trackPageView(pathname?: string): void {
  if (!initialized) return;
  posthog.capture('$pageview', pathname ? { $current_url: window.location.href, path: pathname } : undefined);
}

/** Associate web analytics with the authenticated Supabase user UUID (no PII). */
export function identifyUser(userId: string): void {
  if (!initialized) return;
  posthog.identify(userId);
}

/** Clear analytics identity on sign-out. */
export function resetAnalytics(): void {
  if (!initialized) return;
  posthog.reset();
}

/** Capture a named product/funnel event. */
export function trackEvent(name: string, props?: Record<string, unknown>): void {
  if (!initialized) return;
  posthog.capture(name, props);
}
