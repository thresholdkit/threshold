import { httpErrors, matchRoute } from "@thresholdkit/gateway";
import { toSafeListener } from "@thresholdkit/utilities";
import { Hono } from "hono";
import { methodNotAllowed } from "hono/method-not-allowed";
import { randomUUID } from "node:crypto";

import type { Threshold } from "../instance/createThreshold";
import type { ServedRoute } from "./servedRoute";

import { toActionHandler } from "./actionHandler";
import { type AppContext, type AppEnv, fail } from "./answers";
import { versionsInstead } from "./apiVersion";
import { toCatalogHandler } from "./catalogHandler";
import { headerNames } from "./headerNames";
import { addStatus, createDatabaseCheck, systemStates } from "./status";

export type App = Hono<AppEnv>;

// A path's segments, a param as 1. Hono takes the first route that matches, so a written segment goes before a param.
const shapeOf = ({ path }: ServedRoute) =>
  path
    .split("/")
    .map((segment) => (segment.startsWith(":") ? "1" : "0"))
    .join("");

// The HTTP app of one instance: every route of the root API and of its composition's modules, each run through the Door,
// and the status of the process.
export const createApp = ({
  isDraining = () => false,
  onError,
  threshold
}: {
  // Whether the process is about to stop, so that `/status` sends no new work to it.
  isDraining?: () => boolean;
  // Told about an unexpected error. The answer says nothing of it.
  onError: (a: { error: Error; requestId: string }) => void;
  threshold: Pick<Threshold, "act" | "apply" | "composition" | "ping" | "run">;
}): App => {
  const report = toSafeListener(onError);
  const { router } = threshold.composition;
  const served: ReadonlyArray<ServedRoute> = router.getRoutes();
  const app: App = new Hono<AppEnv>();

  app.use(async (c, next) => {
    c.set("requestId", randomUUID());
    await next();
    c.header(headerNames.requestId, c.var.requestId);
    c.header(headerNames.cacheControl, "no-store");

    // A connection that stays open after its answer would hold a stop.
    if (isDraining()) {
      c.header(headerNames.connection, "close");
    }
  });
  app.use(
    methodNotAllowed({
      app,
      onMethodNotAllowed: (c: AppContext, methods) => {
        c.header(headerNames.allow, methods.join(", "));

        return fail({ c, error: httpErrors.methodNotAllowed });
      }
    })
  );

  // Outside every version, so no module can take these paths. They ask for no key and never reach the Door.
  addStatus({
    app,
    systems: {
      db: createDatabaseCheck(threshold.ping),
      // Whether the process takes new requests.
      requests: async () => (isDraining() ? systemStates.down : systemStates.up),
      // Up for as long as the process answers, also while it drains, so that a liveness probe lets a stop finish.
      system: async () => systemStates.up
    }
  });

  for (const route of served.toSorted((a, b) => shapeOf(a).localeCompare(shapeOf(b)))) {
    app.on(
      route.method,
      route.path,
      matchRoute({
        action: (own) => toActionHandler({ route: own, threshold }),
        operation: ({ action }) => toCatalogHandler({ onError: report, operation: action, threshold }),
        route
      })
    );
  }

  // No route of an unsupported version exists, so this answers every method, and reads no key.
  app.notFound((c) => {
    const supportedVersions = versionsInstead(c.req.path);

    return supportedVersions
      ? fail({ c, error: httpErrors.unsupportedApiVersion, supportedVersions: [...supportedVersions] })
      : fail({ c, error: httpErrors.notFound });
  });
  app.onError((error, c) => {
    report({ error, requestId: c.var.requestId });

    return fail({ c, error: httpErrors.internalError });
  });

  return app;
};
