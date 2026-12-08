import {
  BrowserClient,
  Scope,
  defaultStackParser,
  getDefaultIntegrations,
  makeFetchTransport,
} from '@sentry/browser';

type ExtensionSurface = 'sidepanel' | 'reader' | 'background';

// Exclude integrations that attach global listeners on shared browser environments.
const integrations = getDefaultIntegrations({}).filter(
  (defaultIntegration) =>
    !['BrowserApiErrors', 'Breadcrumbs', 'GlobalHandlers'].includes(defaultIntegration.name),
);

let scope: Scope | null = null;
let handlersAttached = false;

/** Initialize an isolated Sentry client & scope in production builds only (never content scripts). */
export function initExtensionSentry(surface: ExtensionSurface): Scope | null {
  if (!import.meta.env.PROD) return null;
  if (scope) return scope;
  const dsn = (import.meta.env.VITE_SENTRY_DSN as string | undefined)?.trim();
  if (!dsn) return null;

  const client = new BrowserClient({
    dsn,
    transport: makeFetchTransport,
    stackParser: defaultStackParser,
    integrations,
    environment: (import.meta.env.MODE as string | undefined) || 'production',
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
    },
  });

  const nextScope = new Scope();
  nextScope.setClient(client);
  nextScope.setTag('surface', surface);
  client.init();
  scope = nextScope;
  return scope;
}

/**
 * Firefox lists error reports as optional "technical and interaction data", which the user can
 * decline at install and change later in the add-on's permissions. Chrome has no such choice.
 */
let reportingAllowed: Promise<boolean> | null = null;
function errorReportingAllowed(): Promise<boolean> {
  if (!import.meta.env.FIREFOX) return Promise.resolve(true);
  reportingAllowed ??= chrome.permissions
    .contains({ data_collection: ['technicalAndInteraction'] } as chrome.permissions.Permissions)
    .catch(() => false);
  return reportingAllowed;
}
if (import.meta.env.FIREFOX) {
  const forget = () => { reportingAllowed = null; };
  chrome.permissions?.onAdded?.addListener(forget);
  chrome.permissions?.onRemoved?.addListener(forget);
}

/** Capture an exception through the isolated extension scope without throwing. */
export function captureExtensionError(error: unknown, context?: Record<string, unknown>): void {
  if (!scope) return;
  void errorReportingAllowed().then((allowed) => { if (allowed) sendToSentry(error, context); });
}

function sendToSentry(error: unknown, context?: Record<string, unknown>): void {
  if (!scope) return;
  try {
    if (context) {
      const child = scope.clone();
      child.setContext('details', context);
      child.captureException(error);
      return;
    }
    scope.captureException(error);
  } catch {
    // Error reporting must never crash the extension UI or service worker.
  }
}

/** Attach isolated error and unhandledrejection listeners for an extension-owned surface. */
export function attachExtensionErrorHandlers(surface: ExtensionSurface): void {
  const activeScope = initExtensionSentry(surface);
  if (!activeScope || handlersAttached) return;
  handlersAttached = true;

  globalThis.addEventListener?.('error', (event: Event) => {
    const errorEvent = event as ErrorEvent;
    const err = errorEvent.error ?? errorEvent.message;
    if (err) captureExtensionError(err);
  });
  globalThis.addEventListener?.('unhandledrejection', (event: Event) => {
    captureExtensionError((event as PromiseRejectionEvent).reason);
  });
}
