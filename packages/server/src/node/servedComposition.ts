import type { Composition } from "@thresholdkit/gateway";
import type { Hono } from "hono";

/** What a server is started with: a composition, and what describes its API. */
export type ServedComposition<TenantRef, Kind extends string> = Composition<TenantRef, Kind> & {
  /** Makes the app that serves the documentation, at paths of its own. It is called once, at the start, unless `API_DOCS` is false. */
  docs?: () => Hono;
};
