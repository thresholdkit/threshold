// Over the app and PostgreSQL, with real keys: each route lets in a caller that holds what its row names, answers 403 to
// one that lacks it although it holds all else, and 401 to a request without a key. A refused request writes nothing.
import type { ReadonlyList } from "@thresholdkit/utilities";

import { accessPermissions, createKeySubject } from "@thresholdkit/gateway";
import { assert, describe, expect } from "vite-plus/test";
import { z } from "zod";

import { type ApiClient, itWithApi } from "./apiClient.testUtils";
import { type Named, routeRows, routeTable } from "./routeAccess.testUtils";
import { applyRequest } from "./runtime.testUtils";

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";
const statuses = { forbidden: 403, ok: 200, unauthorized: 401 } as const;
const everyPermission = Object.values(accessPermissions);
const nothingNamed = { bindingId: UNKNOWN_ID, callerKeyId: UNKNOWN_ID, keyId: UNKNOWN_ID, roleId: UNKNOWN_ID };

const listedBinding = z.object({ id: z.string(), subject: z.string() });
const listedBindings = listedBinding.array();
const listedBindingsSchema = z.object({ bindings: listedBindings });

const callerWith = async ({ api, permissions }: { api: ApiClient; permissions: ReadonlyList<string> }) => {
  const roleId = await api.createRole({ name: "caller", permissions });

  return api.createKey(roleId);
};

const everyPermissionBut = (withheld: string) => everyPermission.filter((permission) => permission !== withheld);

const bindingIdOf = async ({ api, keyId }: { api: ApiClient; keyId: string }) => {
  const response = await api.send({ path: "/threshold/v1/bindings" });
  const { bindings } = listedBindingsSchema.parse(await response.json());

  const found = bindings.find(({ subject }) => subject === createKeySubject(keyId));

  assert(found);

  return found.id;
};

// Made by the owner, for a request to name.
const namedBy = async (api: ApiClient): Promise<Named> => {
  const bystanderRoleId = await api.createRole({ name: "bystander", permissions: [] });
  const { id: keyId } = await api.createKey(bystanderRoleId);
  const roleId = await api.createRole({ name: "spare", permissions: [] });

  return { bindingId: await bindingIdOf({ api, keyId }), keyId, roleId };
};

// What the routes that write can change, as the owner reads it. Who the owner is, no route tells.
const storedFor = async (api: ApiClient) => {
  const read = async (path: string) => {
    const response = await api.send({ path });

    expect(response.status).toBe(statuses.ok);

    return response.json();
  };

  return {
    bindings: await read("/threshold/v1/bindings"),
    keys: await read("/threshold/v1/keys"),
    ledger: await read("/threshold/v1/catalog/ledger"),
    roles: await read("/threshold/v1/roles")
  };
};

const withheldCases = routeTable.permission.flatMap(({ needs, ...row }) =>
  needs.map((withheld) => ({ ...row, withheld }))
);

describe("a route that takes a permission", () => {
  itWithApi.for(routeTable.permission)(
    "lets in $method $path a key that holds only what it needs",
    async ({ method, needs, request, status }, { api }) => {
      const named = await namedBy(api);
      const caller = await callerWith({ api, permissions: needs });

      const response = await api.send({ ...request(named), key: caller.key, method });

      expect(response.status).toBe(status);
      // An apply runs while its answer is read.
      await response.text();
    }
  );

  itWithApi("applies the migration of a key that may only migrate", async ({ api }) => {
    const caller = await callerWith({ api, permissions: [accessPermissions.catalogMigrate] });

    const response = await api.send({
      body: applyRequest,
      key: caller.key,
      method: "POST",
      path: "/threshold/v1/catalog/apply"
    });
    await response.text();
    const ledger = await api.send({ path: "/threshold/v1/catalog/ledger" });

    expect(await ledger.json()).toMatchObject([{ catalogVersion: 1, name: "001-first" }]);
  });

  itWithApi.for(withheldCases)(
    "answers 403 to $method $path from a key that holds every permission but $withheld, and writes nothing",
    async ({ method, request, withheld }, { api }) => {
      const named = await namedBy(api);
      const caller = await callerWith({ api, permissions: everyPermissionBut(withheld) });
      const before = await storedFor(api);

      const response = await api.send({ ...request(named), key: caller.key, method });

      expect(response.status).toBe(statuses.forbidden);
      expect(await response.json()).toMatchObject({ code: "forbidden" });
      expect(await storedFor(api)).toStrictEqual(before);
    }
  );
});

describe("a route that only an owner may use", () => {
  itWithApi.for(routeTable.owner)(
    "lets the owner in to $method $path",
    async ({ method, request, status }, { api }) => {
      const named = await namedBy(api);

      const response = await api.send({ ...request(named), method });

      expect(response.status).toBe(status);
    }
  );

  itWithApi.for(routeTable.owner)(
    "answers 403 to $method $path from a key with every permission, and the owner stays",
    async ({ method, request, status }, { api }) => {
      const named = await namedBy(api);
      const caller = await callerWith({ api, permissions: everyPermission });
      const before = await storedFor(api);

      const response = await api.send({ ...request(named), key: caller.key, method });
      const after = await storedFor(api);
      const byOwner = await api.send({ ...request(named), method });

      expect(response.status).toBe(statuses.forbidden);
      expect(await response.json()).toMatchObject({ code: "forbidden" });
      expect(after).toStrictEqual(before);
      // Only the owner may do this, so the owner is still the same one.
      expect(byOwner.status).toBe(status);
    }
  );
});

describe("a route that is open to every caller with a key", () => {
  itWithApi.for(routeTable.list)(
    "lets in $method $path a key with a role without permissions",
    async ({ method, request, status }, { api }) => {
      const named = await namedBy(api);
      const caller = await callerWith({ api, permissions: [] });

      const response = await api.send({ ...request({ ...named, callerKeyId: caller.id }), key: caller.key, method });

      expect(response.status).toBe(status);
    }
  );

  itWithApi.for(routeTable.list)(
    "lets in $method $path a key whose only binding was removed, showing it nothing",
    async ({ method, request, status, unboundAnswer }, { api }) => {
      const named = await namedBy(api);
      const caller = await callerWith({ api, permissions: [] });
      const bindingId = await bindingIdOf({ api, keyId: caller.id });
      const unbound = await api.send({ method: "DELETE", path: `/threshold/v1/bindings/${bindingId}` });

      expect(unbound.status).toBe(statuses.ok);

      const response = await api.send({ ...request({ ...named, callerKeyId: caller.id }), key: caller.key, method });

      expect(response.status).toBe(status);
      expect(await response.json()).toStrictEqual(unboundAnswer);
    }
  );

  itWithApi.for([accessPermissions.keysManage, accessPermissions.bindingsManage])(
    "answers 403 to revoking another key without %s, and writes nothing",
    async (withheld, { api }) => {
      const { keyId } = await namedBy(api);
      const caller = await callerWith({ api, permissions: everyPermissionBut(withheld) });
      const before = await storedFor(api);

      const response = await api.send({
        body: { keyId },
        key: caller.key,
        method: "POST",
        path: "/threshold/v1/keys/revoke"
      });

      expect(response.status).toBe(statuses.forbidden);
      expect(await response.json()).toMatchObject({ code: "forbidden" });
      expect(await storedFor(api)).toStrictEqual(before);
    }
  );
});

describe("a request without a key", () => {
  itWithApi.for(routeRows)("answers 401 to $method $path", async ({ method, request }, { api }) => {
    const response = await api.send({ ...request(nothingNamed), key: null, method });

    expect(response.status).toBe(statuses.unauthorized);
  });
});
