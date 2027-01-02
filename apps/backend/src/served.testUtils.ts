// The instance served over a socket, for tests of the SDK and its command, which speak HTTP to an address.
import { createApp, serveApp } from "@thresholdkit/server";
import { expect, vi } from "vite-plus/test";

import { type ApiClient, startApiClient } from "./apiClient.testUtils";
import { itWithOwnedInstance } from "./database.testUtils";
import { startTestThreshold } from "./runtime.testUtils";

export type Served = { api: ApiClient; host: string; viewerKey: string };

export const itWithServer = itWithOwnedInstance.extend<{ served: Served }>({
  served: async ({ instance: { connection, ownerKey } }, use) => {
    const threshold = await startTestThreshold(connection);
    const onError = vi.fn();
    const draining = new AbortController();
    const app = createApp({ isDraining: () => draining.signal.aborted, onError, threshold });
    const server = await serveApp({ app, draining, gracePeriodMs: 0, onError, port: 0, threshold });
    const api = { ...startApiClient({ app, ownerKey }), onError };

    try {
      const { key } = await api.createViewerKey();
      await use({ api, host: `http://127.0.0.1:${server.port}`, viewerKey: key });

      expect(onError).not.toHaveBeenCalled();
    } finally {
      await server.stop();
    }
  }
});
