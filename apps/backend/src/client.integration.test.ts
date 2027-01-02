// The SDK against the instance served over a socket on PostgreSQL: a key with the viewer role reads the grants that
// migrations stored and generates a structure of them, and an unknown key is refused.
import { createThreshold, type Structure } from "@thresholdkit/node";
import { runThreshold } from "@thresholdkit/node/testing";
import { createApp, serveApp } from "@thresholdkit/server";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, vi } from "vite-plus/test";

import { type ApiClient, linesOf, startApiClient } from "./apiClient.testUtils";
import { itWithOwnedInstance } from "./database.testUtils";
import { applyRequestOf, createHistoryDays, startTestThreshold } from "./runtime.testUtils";

// What the app is written against. No migration creates `audit`.
const structure = {
  grants: {
    audit: { type: "boolean" },
    "history-days": { max: 90, min: null, type: "number", valueType: "integer" },
    models: { options: ["gpt", "claude"], type: "enumSet" },
    sso: { type: "boolean" },
    tier: { options: ["standard", "priority"], type: "enum" }
  },
  version: 1
} as const;

const createGrants = [
  { definition: "grant", key: "tier", op: "create", spec: { options: ["standard", "priority"], type: "enum" } },
  { definition: "grant", key: "sso", op: "create", spec: { type: "boolean" } },
  { definition: "grant", key: "models", op: "create", spec: { options: ["gpt", "claude"], type: "enumSet" } },
  createHistoryDays
];

// The server answers the options sorted by code units, whatever order they were written in.
const storedGrants = {
  "history-days": { key: "history-days", max: 90, min: null, type: "number", valueType: "integer" },
  models: { key: "models", options: ["claude", "gpt"], type: "enumSet" },
  sso: { key: "sso", type: "boolean" },
  tier: { key: "tier", options: ["priority", "standard"], type: "enum" }
} as const;

type Served = { api: ApiClient; host: string; viewerKey: string };

const itWithServer = itWithOwnedInstance.extend<{ served: Served }>({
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

// Applies one migration with the owner's key.
const apply = async ({ api, ...migration }: { api: ApiClient } & Parameters<typeof applyRequestOf>[0]) => {
  const response = await api.send({
    body: applyRequestOf(migration),
    method: "POST",
    path: "/threshold/v1/catalog/apply"
  });

  expect(linesOf(await response.text()).at(-1)).toMatchObject({ status: "success", type: "done" });
};

const clientOf = ({ host, viewerKey }: Served) => createThreshold({ host, key: viewerKey, structure });

const itWithGrants = itWithServer.extend<{ th: ReturnType<typeof clientOf> }>({
  th: async ({ served }, use) => {
    await apply({ api: served.api, ops: createGrants });
    await use(clientOf(served));
  }
});

// The structure that the command writes for a viewer key, loaded as the app would import it.
const itWithGeneratedStructure = itWithGrants.extend<{ generated: Structure }>({
  generated: async ({ served: { host, viewerKey }, th: _stored }, use) => {
    const directory = await mkdtemp(join(tmpdir(), "app-"));

    try {
      const exitCode = await runThreshold({
        args: ["generate"],
        directory,
        env: { THRESHOLD_HOST: host, THRESHOLD_KEY: viewerKey },
        write: () => undefined
      });

      expect(exitCode).toBe(0);

      const { structure: written } = await import(
        /* @vite-ignore */ pathToFileURL(join(directory, "src/threshold/structure.ts")).href
      );
      await use(written);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  }
});

describe("the SDK against a server", () => {
  itWithServer("a viewer key reads an empty catalog", async ({ served }) => {
    expect(await clientOf(served).grants()).toStrictEqual([]);
  });

  itWithServer("an unknown key throws unauthenticated with 401 and a request id", async ({ served }) => {
    const th = createThreshold({ host: served.host, key: "unknown-key", structure });

    await expect(th.grants()).rejects.toMatchObject({
      code: "unauthenticated",
      requestId: expect.any(String),
      status: 401
    });
  });

  itWithGrants("reads every stored grant, sorted by key", async ({ th }) => {
    expect(await th.grants()).toStrictEqual([
      storedGrants["history-days"],
      storedGrants.models,
      storedGrants.sso,
      storedGrants.tier
    ]);
  });

  itWithGrants.for(["history-days", "models", "sso", "tier"] as const)(
    "reads the definition of %s",
    async (key, { th }) => {
      expect(await th.grant(key).definition()).toStrictEqual(storedGrants[key]);
    }
  );

  itWithGeneratedStructure.for(["history-days", "models", "sso", "tier"] as const)(
    "reads the definition of %s through the generated structure",
    async (key, { generated, served: { host, viewerKey } }) => {
      const th = createThreshold({ host, key: viewerKey, structure: generated });

      expect(await th.grant(key).definition()).toStrictEqual(storedGrants[key]);
    }
  );

  itWithGrants("throws grant_missing for a grant that no migration created", async ({ th }) => {
    await expect(th.grant("audit").definition()).rejects.toMatchObject({ code: "grant_missing", status: 200 });
  });

  itWithGrants("throws grant_missing for the old name of a renamed grant", async ({ served, th }) => {
    await apply({
      api: served.api,
      expectedHeadVersion: 1,
      migration: "002-rename",
      ops: [{ definition: "grant", from: "sso", op: "rename", to: "single-sign-on" }]
    });

    await expect(th.grant("sso").definition()).rejects.toMatchObject({ code: "grant_missing", status: 200 });
  });
});
