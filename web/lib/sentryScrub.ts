import type { Breadcrumb, ErrorEvent } from "@sentry/nextjs";

/**
 * Links in Nibbl carry secrets: receipt tokens, table tokens, invite and
 * reset tokens, order tracking keys. They're removed from every URL before
 * an error report leaves the browser or server.
 */
export function scrubUrl(raw?: string): string | undefined {
  if (!raw) return raw;
  return raw
    .replace(/\/r\/[^/?#]+/g, "/r/:ref")
    .replace(/\/verify\/[^/?#]+/g, "/verify/:ref")
    .replace(/\/t\/[^/?#]+/g, "/t/:table")
    .replace(/\/unsubscribe\/[^/?#]+/g, "/unsubscribe/:token")
    .replace(/\/c\/[^/?#]+/g, "/c/:code")
    .replace(/\?[^#]*/, (q) => (q.length > 1 ? "?:query" : q));
}

function scrubCrumb(c: Breadcrumb): Breadcrumb {
  if (c.data) {
    for (const k of ["url", "to", "from"]) {
      if (typeof c.data[k] === "string") c.data[k] = scrubUrl(c.data[k] as string);
    }
  }
  return c;
}

/** beforeSend for every Sentry client: strip secrets and personal data. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    event.request.url = scrubUrl(event.request.url);
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.query_string;
    delete event.request.data;
  }
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(scrubCrumb);
  delete event.user;
  return event;
}
