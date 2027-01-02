// The app over a prepared instance, and what an HTTP client sends it, with the first owner's key unless it names another.
import { createApp, type App } from "@thresholdkit/server";
import { type Nullable, type ReadonlyList } from "@thresholdkit/utilities";
import { assert, expect, type Mock, vi } from "vite-plus/test";
import { z } from "zod";

import { itWithOwnedInstance } from "./database.testUtils";
import { startTestThreshold } from "./runtime.testUtils";

const OK = 200;

const roleSchema = z.object({ id: z.string(), name: z.string() });
const rolesSchema = z.object({ roles: roleSchema.array() });
const createdSchema = z.object({ id: z.string() });
const createdKeySchema = z.object({ id: z.string(), key: z.string() });

// The messages of an apply's whole answer.
export const linesOf = (text: string) =>
  text.split("\n").flatMap((line) => (line ? [JSON.parse(line) as unknown] : []));

export const startApiClient = ({ app, ownerKey }: { app: App; ownerKey: string }) => {
  const send = async ({
    body,
    key = ownerKey,
    method = "GET",
    path,
    signal,
    target
  }: {
    body?: unknown;
    key?: Nullable<string>;
    method?: string;
    path: string;
    signal?: AbortSignal;
    target?: string;
  }) =>
    app.request(path, {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(key === null ? {} : { Authorization: `Bearer ${key}` }),
        ...(target === undefined ? {} : { "Threshold-Target": target })
      },
      method,
      signal
    });

  const createRole = async ({ name, permissions }: { name: string; permissions: ReadonlyList<string> }) => {
    const response = await send({
      body: { name, permissions, scopeKind: "instance" },
      method: "POST",
      path: "/threshold/v1/roles"
    });

    expect(response.status).toBe(OK);

    return createdSchema.parse(await response.json()).id;
  };

  const createKey = async (roleId: string) => {
    const response = await send({ body: { name: "reader", roleId }, method: "POST", path: "/threshold/v1/keys" });

    expect(response.status).toBe(OK);

    return createdKeySchema.parse(await response.json());
  };

  // A key of the role that the instance has for reading.
  const createViewerKey = async () => {
    const response = await send({ path: "/threshold/v1/roles" });

    expect(response.status).toBe(OK);

    const { roles } = rolesSchema.parse(await response.json());
    const viewer = roles.find(({ name }) => name === "viewer");

    assert(viewer);

    return createKey(viewer.id);
  };

  return { app, createKey, createRole, createViewerKey, send };
};

// A test that expects a failure checks `onError` and then clears it.
export type ApiClient = ReturnType<typeof startApiClient> & { onError: Mock };

// `extend`, not `createItWithServerLogin`, because the instance must be closed before the login is dropped.
export const itWithApi = itWithOwnedInstance.extend<{ api: ApiClient }>({
  api: async ({ instance: { connection, ownerKey } }, use) => {
    const threshold = await startTestThreshold(connection);
    const onError = vi.fn();

    try {
      await use({ ...startApiClient({ app: createApp({ onError, threshold }), ownerKey }), onError });

      expect(onError).not.toHaveBeenCalled();
    } finally {
      await threshold.close();
    }
  }
});
