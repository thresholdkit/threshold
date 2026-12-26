// The Community Edition's routes over its own composition and instance, against PostgreSQL, with a real key.
import { outletRoutesOf } from "@thresholdkit/gateway";
import { createApp, type App } from "@thresholdkit/server";
import { type Nullable } from "@thresholdkit/utilities";
import { assert, describe, expect, type Mock, vi } from "vite-plus/test";
import { z } from "zod";

import { composition } from "./composition";
import { itWithOwnedInstance } from "./database.testUtils";
import { startTestThreshold } from "./runtime.testUtils";

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

const statuses = { badRequest: 400, conflict: 409, forbidden: 403, notFound: 404, ok: 200, unauthorized: 401 } as const;

const text = z.string();
const named = z.object({ id: text, name: text });
const createdSchema = z.object({ id: text });
const createdKeySchema = z.object({ id: text, key: text });
const listedRoles = named.array();
const listedKeys = named.array();
const listedRolesSchema = z.object({ roles: listedRoles });
const listedKeysSchema = z.object({ keys: listedKeys });
const listedBinding = z.object({ id: text, roleId: text });
const listedBindings = listedBinding.array();
const listedBindingsSchema = z.object({ bindings: listedBindings });

// The first owner's key and a way to send what an HTTP client sends.
const startClient = async ({ app, ownerKey }: { app: App; ownerKey: string }) => {
  const send = async ({
    body,
    key = ownerKey,
    method = "GET",
    path,
    target
  }: {
    body?: unknown;
    key?: Nullable<string>;
    method?: string;
    path: string;
    target?: string;
  }) =>
    app.request(path, {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(key === null ? {} : { Authorization: `Bearer ${key}` }),
        ...(target === undefined ? {} : { "Threshold-Target": target })
      },
      method
    });

  const createRole = async (name: string) => {
    const response = await send({
      body: { name, permissions: [], scopeKind: "instance" },
      method: "POST",
      path: "/threshold/v1/roles"
    });

    expect(response.status).toBe(statuses.ok);

    return createdSchema.parse(await response.json()).id;
  };

  const createKey = async (roleId: string) => {
    const response = await send({ body: { name: "reader", roleId }, method: "POST", path: "/threshold/v1/keys" });

    expect(response.status).toBe(statuses.ok);

    return createdKeySchema.parse(await response.json());
  };

  const roleNamed = async (name: string) => {
    const response = await send({ path: "/threshold/v1/roles" });
    const { roles } = listedRolesSchema.parse(await response.json());
    const found = roles.find((role) => role.name === name);

    assert(found);

    return found.id;
  };

  return { app, createKey, createRole, roleNamed, send };
};

// A migrated database, the app's HTTP routes on it and the key of the first owner. `extend`, not
// `createItWithServerLogin`, because the instance must be closed before the login is dropped.
type Client = Awaited<ReturnType<typeof startClient>> & {
  // A test that expects a failure checks it and then clears it.
  onError: Mock;
};

const itWithClient = itWithOwnedInstance.extend<{ client: Client }>({
  client: async ({ instance: { connection, ownerKey } }, use) => {
    const threshold = await startTestThreshold(connection);
    const onError = vi.fn();

    try {
      const client = await startClient({ app: createApp({ onError, threshold }), ownerKey });
      await use({ ...client, onError });

      expect(onError).not.toHaveBeenCalled();
    } finally {
      await threshold.close();
    }
  }
});

describe("the app's routes", () => {
  itWithClient("creates a role and a key with it, lists them and takes them away again", async ({ client }) => {
    const roleId = await client.createRole("auditor");
    const created = await client.createKey(roleId);

    const listed = await client.send({ path: "/threshold/v1/keys" });

    expect(listed.status).toBe(statuses.ok);
    expect(listedKeysSchema.parse(await listed.json()).keys.map(({ id }) => id)).toContain(created.id);

    const revoked = await client.send({
      body: { keyId: created.id },
      method: "POST",
      path: "/threshold/v1/keys/revoke"
    });

    expect(revoked.status).toBe(statuses.ok);
    expect(await revoked.json()).toStrictEqual({ transferred: [] });

    const bindings = await client.send({ path: "/threshold/v1/bindings" });
    const binding = listedBindingsSchema.parse(await bindings.json()).bindings.find((entry) => entry.roleId === roleId);
    const unbound = await client.send({ method: "DELETE", path: `/threshold/v1/bindings/${binding?.id}` });

    expect(unbound.status).toBe(statuses.ok);

    const deleted = await client.send({ method: "DELETE", path: `/threshold/v1/roles/${roleId}` });

    expect(deleted.status).toBe(statuses.ok);
  });

  itWithClient("answers 409 to deleting a role that a key still has", async ({ client }) => {
    const roleId = await client.createRole("auditor");
    await client.createKey(roleId);

    const response = await client.send({ method: "DELETE", path: `/threshold/v1/roles/${roleId}` });

    expect(response.status).toBe(statuses.conflict);
    expect(await response.json()).toMatchObject({
      code: "role_in_use",
      message: "The role is still assigned. Remove its assignments first."
    });
  });

  itWithClient("answers 401 to a key that was revoked", async ({ client }) => {
    const created = await client.createKey(await client.roleNamed("viewer"));
    await client.send({ body: { keyId: created.id }, method: "POST", path: "/threshold/v1/keys/revoke" });

    const response = await client.send({ key: created.key, path: "/threshold/v1/roles" });

    expect(response.status).toBe(statuses.unauthorized);
    expect(await response.json()).toMatchObject({
      code: "unauthenticated",
      message: "The request has no valid API key."
    });
  });

  itWithClient("answers 403 to a key without the permission", async ({ client }) => {
    const viewer = await client.createKey(await client.roleNamed("viewer"));

    const response = await client.send({
      body: { name: "auditor", permissions: [], scopeKind: "instance" },
      key: viewer.key,
      method: "POST",
      path: "/threshold/v1/roles"
    });

    expect(response.status).toBe(statuses.forbidden);
    expect(await response.json()).toMatchObject({ code: "forbidden" });
  });

  itWithClient("answers 404 to a role that does not exist", async ({ client }) => {
    const response = await client.send({ method: "DELETE", path: `/threshold/v1/roles/${UNKNOWN_ID}` });

    expect(response.status).toBe(statuses.notFound);
    expect(await response.json()).toMatchObject({ code: "role_not_found", message: "There is no such role here." });
  });

  itWithClient("answers 400 with the refused field of an action's input", async ({ client }) => {
    const response = await client.send({ method: "DELETE", path: "/threshold/v1/roles/not-an-id" });

    expect(response.status).toBe(statuses.badRequest);
    expect(await response.json()).toMatchObject({ code: "invalid_input", fields: [["roleId"]] });
  });

  itWithClient.for([
    { code: "target_invalid", status: statuses.badRequest, target: "nonsense" },
    { code: "target_invalid", status: statuses.badRequest, target: "instance, instance" },
    { code: "target_invalid", status: statuses.badRequest, target: "" },
    { code: "scope_unavailable", status: statuses.notFound, target: "board:b1" }
  ])("answers $status to the target $target, never the default scope", async ({ code, status, target }, { client }) => {
    const response = await client.send({ path: "/threshold/v1/roles", target });

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ code });
  });

  itWithClient.for([
    { key: null, what: "no key" },
    { key: "th_sk_unknown", what: "an unknown key" }
  ])("answers 401 to $what before it judges the target or reads the body", async ({ key }, { client }) => {
    const pull = vi.fn();
    const request = new Request("http://localhost/threshold/v1/roles?extra=1", {
      body: new ReadableStream({ pull }, { highWaterMark: 0 }),
      duplex: "half",
      headers: {
        "Content-Type": "text/plain",
        "Threshold-Target": "nonsense",
        ...(key === null ? {} : { Authorization: `Bearer ${key}` })
      },
      method: "POST"
    });

    const response = await client.app.request(request);

    expect(response.status).toBe(statuses.unauthorized);
    expect(response.headers.get("WWW-Authenticate")).toBe("Bearer");
    expect(pull).not.toHaveBeenCalled();
  });

  itWithClient.for(outletRoutesOf(composition.access))(
    "answers 401 to $method $path without a key",
    async (route, { client }) => {
      const response = await client.send({
        key: null,
        method: route.method,
        path: route.path.replaceAll(/:[A-Za-z0-9]+/gu, UNKNOWN_ID)
      });

      expect(response.status).toBe(statuses.unauthorized);
    }
  );
});
