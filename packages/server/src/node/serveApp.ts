import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { serve } from "@hono/node-server";
import { APPLY_TIMEOUT_MS } from "@thresholdkit/engine";
import { MS_PER_SECOND, type Nullable, toSafeListener } from "@thresholdkit/utilities";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

import type { App } from "../http/createApp";
import type { Threshold } from "../instance/createThreshold";

const GRACE_PERIOD_SECONDS = 5;

export type ServedApp = {
  // The port that it listens on.
  port: number;
  // Stops, and then closes the instance. Calling it again gives the same promise.
  stop: () => Promise<void>;
};

// Serves an app of one instance over HTTP. It resolves once it listens and rejects when it cannot, and then the instance
// is still the caller's to close.
export const serveApp = async ({
  app,
  draining,
  gracePeriodMs = GRACE_PERIOD_SECONDS * MS_PER_SECOND,
  onError,
  port,
  stopTimeoutMs = APPLY_TIMEOUT_MS,
  threshold
}: {
  app: Pick<App, "fetch">;
  // Aborted as soon as a stop begins. Give the app's `isDraining` its signal.
  draining: AbortController;
  // How long a stop still takes new requests.
  gracePeriodMs?: number;
  // Told about an error of the server itself.
  onError: (a: { error: Error }) => void;
  // 0 takes a free port.
  port: number;
  // How long a stop waits for requests under way before it cuts their connections. The default is the longest apply.
  stopTimeoutMs?: number;
  threshold: Pick<Threshold, "close">;
}): Promise<ServedApp> => {
  // The adapter would otherwise replace the global Request and Response of the whole process. It makes a server of
  // node:http unless it is given another one.
  const server = serve({ fetch: app.fetch, overrideGlobalObjects: false, port }) as Server;
  await once(server, "listening");
  const report = toSafeListener(onError);
  server.on("error", (error) => report({ error }));

  const drain = async () => {
    draining.abort();
    await delay(gracePeriodMs);

    const closed = once(server, "close");
    server.close();
    const cut = setTimeout(() => server.closeAllConnections(), stopTimeoutMs);
    await closed;
    clearTimeout(cut);
    await threshold.close();
  };
  let stopped: Nullable<Promise<void>> = null;

  return { port: (server.address() as AddressInfo).port, stop: () => (stopped ??= drain()) };
};
