import { describe, expect } from "vite-plus/test";

import type { Structure } from "../structure/structure";

import { createThreshold } from "../client/createThreshold";
import { catalogOf, type CatalogServer, itWithCatalogServer } from "./catalogServer.testUtils";

const structure = {
  grants: {
    "history-days": { max: 365, min: 1, type: "number", valueType: "integer" },
    models: { options: ["gpt", "claude"], type: "enumSet" },
    sso: { type: "boolean" },
    tier: { options: ["standard", "priority"], type: "enum" }
  },
  version: 1
} as const satisfies Structure;

// As the server answers them: the options sorted by code units.
const served = {
  ...structure.grants,
  models: { options: ["claude", "gpt"], type: "enumSet" },
  tier: { options: ["priority", "standard"], type: "enum" }
} as const;

const clientOf = ({ host }: CatalogServer) => createThreshold({ host, key: "key", structure });

describe("definition of a grant", () => {
  itWithCatalogServer.for([
    { grant: served["history-days"], key: "history-days" },
    { grant: served.models, key: "models" },
    { grant: served.sso, key: "sso" },
    { grant: served.tier, key: "tier" }
  ] as const)("reads $key from the server", async ({ grant, key }, { server }) => {
    server.answer = catalogOf(served);

    expect(await clientOf(server).grant(key).definition()).toStrictEqual({ ...grant, key });
  });

  itWithCatalogServer.for([
    {
      code: "grant_missing",
      grants: { ...served, sso: undefined },
      key: "sso",
      message: 'The server has no grant "sso".'
    },
    {
      code: "grant_changed",
      grants: { ...served, sso: { options: ["a"], type: "enum" } },
      key: "sso",
      message: 'The grant "sso" is of the type enum on the server, not boolean.'
    },
    {
      code: "grant_changed",
      grants: { ...served, sso: { type: "text" } },
      key: "sso",
      message: 'The grant "sso" is on the server in a form that this client cannot read.'
    },
    {
      code: "grant_changed",
      grants: { ...served, tier: { type: "enum" } },
      key: "tier",
      message: 'The grant "tier" is on the server in a form that this client cannot read.'
    },
    {
      code: "grant_changed",
      grants: { ...served, "history-days": { ...served["history-days"], valueType: "decimal" } },
      key: "history-days",
      message: 'The grant "history-days" has decimal values on the server, not integer.'
    },
    {
      code: "grant_changed",
      grants: { ...served, models: { options: ["claude", "llama"], type: "enumSet" } },
      key: "models",
      message: 'The grant "models" lost options on the server: "gpt".'
    },
    {
      code: "grant_changed",
      grants: { ...served, tier: { options: [], type: "enum" } },
      key: "tier",
      message: 'The grant "tier" lost options on the server: "standard", "priority".'
    }
  ] as const)("is $code: $message", async ({ code, grants, key, message }, { server }) => {
    server.answer = { ...catalogOf(grants), headers: { "Threshold-Request-Id": "request-3" } };

    await expect(clientOf(server).grant(key).definition()).rejects.toMatchObject({
      code,
      message,
      requestId: "request-3",
      status: 200
    });
  });

  itWithCatalogServer.for([
    { name: "is gone", sso: undefined },
    { name: "is of an unknown kind", sso: { type: "text" } },
    { name: "has another shape", sso: { options: "a", type: "enum" } },
    { name: "is no object", sso: "boolean" }
  ])("of the other grants is still read when one grant $name", async ({ sso }, { server }) => {
    server.answer = catalogOf({ ...served, sso });

    expect(await clientOf(server).grant("tier").definition()).toStrictEqual({ ...served.tier, key: "tier" });
  });

  itWithCatalogServer.for([
    {
      grants: { ...served, audit: { type: "boolean" } },
      key: "sso",
      name: "a new grant",
      read: { key: "sso", type: "boolean" }
    },
    {
      grants: { ...served, models: { options: ["claude", "gpt", "llama"], type: "enumSet" } },
      key: "models",
      name: "a new option",
      read: { key: "models", options: ["claude", "gpt", "llama"], type: "enumSet" }
    },
    {
      grants: { ...served, "history-days": { max: null, min: 30, type: "number", valueType: "integer" } },
      key: "history-days",
      name: "new bounds",
      read: { key: "history-days", max: null, min: 30, type: "number", valueType: "integer" }
    }
  ] as const)("is read as the server has it with $name", async ({ grants, key, read }, { server }) => {
    server.answer = catalogOf(grants);

    expect(await clientOf(server).grant(key).definition()).toStrictEqual(read);
  });

  itWithCatalogServer("is grant_missing for a name that every object has", async ({ server }) => {
    const th = createThreshold<Structure>({
      host: server.host,
      key: "key",
      structure: { grants: { constructor: { type: "boolean" as const } }, version: 1 }
    });

    await expect(th.grant("constructor").definition()).rejects.toMatchObject({ code: "grant_missing" });
  });
});
