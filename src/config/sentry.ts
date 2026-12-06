import * as Sentry from '@sentry/node';
import type { Breadcrumb, ErrorEvent } from '@sentry/node';
import { appInfo } from './app-info.js';
import { env } from './env.js';

// Optional error tracking (SENTRY_DSN). Only errors are sent (no tracing), and nothing that can
// identify a person or unlock an account: request headers, cookies, bodies and query strings are
// removed, user data is never attached, and breadcrumbs keep no URLs' query strings.

let enabled = false;

/** Removes personal data and credentials from an event before it leaves the process. */
export function scrubEvent<T extends ErrorEvent>(event: T): T {
  if (event.request) {
    const { method, url } = event.request;
    event.request = {
      ...(method ? { method } : {}),
      ...(url ? { url: url.split('?')[0] } : {}),
    };
  }
  delete event.user;
  delete event.server_name;
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs
      .map(scrubBreadcrumb)
      .filter((b): b is Breadcrumb => b !== null);
  }
  return event;
}

/** Keeps HTTP breadcrumbs without query strings; drops console ones (log lines can hold data). */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  if (breadcrumb.category === 'console') return null;
  if (breadcrumb.data && typeof breadcrumb.data['url'] === 'string') {
    return {
      ...breadcrumb,
      data: { ...breadcrumb.data, url: breadcrumb.data['url'].split('?')[0] },
    };
  }
  return breadcrumb;
}

/** Starts error tracking when SENTRY_DSN is set. Call once, before anything else runs. */
export function initSentry(service: 'api' | 'worker'): void {
  if (!env.SENTRY_DSN || enabled) return;
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
    release: `${appInfo.name}@${appInfo.version}`,
    // Collect nothing about requests or people automatically (scrubEvent is a second layer).
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
    },
    tracesSampleRate: 0,
    initialScope: { tags: { service } },
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
  });
  enabled = true;
}

/** Reports an unexpected error. `context` must hold ids only, never personal data. */
export function captureError(
  error: unknown,
  context: Record<string, string | undefined> = {},
): void {
  if (!enabled) return;
  const tags = Object.fromEntries(
    Object.entries(context).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  Sentry.captureException(error, { tags });
}

/** Sends queued events before the process exits (at most `timeoutMs`). */
export async function flushSentry(timeoutMs = 2_000): Promise<void> {
  if (enabled) await Sentry.close(timeoutMs);
}
