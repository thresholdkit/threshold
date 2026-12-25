import { createCommands } from "@thresholdkit/engine";
import { ok } from "@thresholdkit/utilities";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { GATEWAY_SCHEMA } from "../database/gatewaySchema";
import { checkComposition } from "./checkComposition";
import { createWorkspace, listPages, ownerStore, workspaceModule } from "./composition.testUtils";
import { defineAction } from "./defineAction";
import { defineActions } from "./defineActions";
import { type ThresholdModule, defineThresholdModule } from "./defineThresholdModule";

const FIXTURE_SCHEMA = "a";

const scopeKinds = ["instance", "workspace"];
const provider = { getMigrations: async () => ({}) };
const shared = {
  actions: defineActions({ actions: { list: listPages }, commands: createCommands("a", ["list"]) }),
  owners: { workspace: ownerStore },
  permissions: { "a:do": ["instance"] },
  scopeKinds: ["instance", "workspace"],
  track: { name: "a", provider, schema: FIXTURE_SCHEMA, tenancy: "instance" }
} as const;

describe("checkComposition", () => {
  it("accepts a valid composition", () => {
    expect(checkComposition({ modules: [workspaceModule], scopeKinds })).toStrictEqual([]);
  });

  it("reports a structure that does not list the instance first", () => {
    expect(checkComposition({ modules: [workspaceModule], scopeKinds: ["workspace", "instance"] })).toStrictEqual([
      'the structure must list scope kind "instance" first'
    ]);
  });

  it.each(["work:space", "work space", ""])("reports the scope kind %j, which no request can name", (kind) => {
    const module = defineThresholdModule({ name: "a", owners: { [kind]: ownerStore }, scopeKinds: [kind] });

    expect(checkComposition({ modules: [module], scopeKinds: ["instance", kind] })).toStrictEqual([
      `the structure has scope kind "${kind}", which no request can name`
    ]);
  });

  it("reports names two modules share", () => {
    const modules = [defineThresholdModule({ ...shared, name: "a" }), defineThresholdModule({ ...shared, name: "b" })];

    expect(checkComposition({ modules, scopeKinds })).toStrictEqual([
      'more than one action is named "a.list"',
      'more than one module declares the owner of scope kind "workspace"',
      'more than one permission is named "a:do"',
      'more than one migration track is named "a"',
      `more than one migration track uses the database schema "${FIXTURE_SCHEMA}"`
    ]);
  });

  it("accepts two modules whose actions have the same short name", () => {
    const moduleOf = (name: string) =>
      defineThresholdModule({
        actions: defineActions({ actions: { list: listPages }, commands: createCommands(name, ["list"]) }),
        name,
        scopeKinds: ["instance"]
      });

    expect(checkComposition({ modules: [moduleOf("a"), moduleOf("b")], scopeKinds: ["instance"] })).toStrictEqual([]);
  });

  it("reports one full name under two keys of a module", () => {
    const module = defineThresholdModule({
      actions: defineActions({
        actions: { again: listPages, list: listPages },
        commands: { again: "a.list", list: "a.list" }
      }),
      name: "a",
      scopeKinds: ["instance"]
    });

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'more than one action is named "a.list"'
    ]);
  });

  it("reports a module listed twice", () => {
    const quota = defineThresholdModule({ name: "quota", scopeKinds: ["instance"] });

    expect(checkComposition({ modules: [quota, quota], scopeKinds: ["instance"] })).toStrictEqual([
      'more than one module is named "quota"'
    ]);
  });

  it("reports a route listed twice", () => {
    const route = { action: "a.list", method: "GET", path: "/v1/a" } as const;
    const twice = defineThresholdModule({ ...shared, name: "a", routes: [route, route] });

    expect(checkComposition({ modules: [twice], scopeKinds })).toStrictEqual([
      'more than one route is declared for "GET /v1/a"'
    ]);
  });

  it("reports a permission that is built in", () => {
    const module = defineThresholdModule({
      name: "a",
      permissions: { "keys:manage": ["instance"] },
      scopeKinds: ["instance"]
    });

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'more than one permission is named "keys:manage"'
    ]);
  });

  it("reports a track that takes the gateway's name and schema", () => {
    const module = defineThresholdModule({
      name: "a",
      scopeKinds: ["instance"],
      track: { name: "gateway", provider, schema: GATEWAY_SCHEMA, tenancy: "instance" }
    });

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'more than one migration track is named "gateway"',
      `more than one migration track uses the database schema "${GATEWAY_SCHEMA}"`
    ]);
  });

  it("reports a module that declares the owner of the instance, which the gateway owns", () => {
    // defineThresholdModule refuses this at compile time, so the check is reached only by untyped callers.
    const module = {
      name: "a",
      owners: { instance: ownerStore },
      scopeKinds: ["instance"]
    } as const satisfies ThresholdModule;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'a module declares the owner of scope kind "instance", which the gateway already owns'
    ]);
  });

  it("reports a module whose name is reserved for the gateway", () => {
    const module = { name: "keys", scopeKinds: ["instance"] } as const satisfies ThresholdModule;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'module name "keys" is reserved for the gateway'
    ]);
  });

  it("reports an action whose prefix is reserved for the gateway", () => {
    const module = {
      actions: defineActions({ actions: { list: listPages }, commands: createCommands("keys", ["list"]) }),
      name: "a",
      scopeKinds: ["instance"]
    } as const satisfies ThresholdModule;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'action "keys.list" uses a name reserved for the gateway'
    ]);
  });

  it("reports a route outside the module's own path, including a path that only starts the same way", () => {
    const module = {
      actions: defineActions({ actions: { list: listPages }, commands: createCommands("workspaces", ["list"]) }),
      name: "workspaces",
      routes: [
        { action: "workspaces.list", method: "GET", path: "/v1/migrations" },
        { action: "workspaces.list", method: "GET", path: "/v1/workspacesX" }
      ],
      scopeKinds: ["instance"]
    } as const satisfies ThresholdModule;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'route "GET /v1/migrations" of module "workspaces" is outside "/v1/workspaces"',
      'route "GET /v1/workspacesX" of module "workspaces" is outside "/v1/workspaces"'
    ]);
  });

  it("reports a route to an action the module does not declare", () => {
    const module = {
      name: "workspaces",
      routes: [{ action: "workspaces.list", method: "GET", path: "/v1/workspaces" }],
      scopeKinds: ["instance"]
    } as const satisfies ThresholdModule;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'route "GET /v1/workspaces" uses action "workspaces.list", which module "workspaces" does not declare'
    ]);
  });

  it("reports an action whose permission is neither built in nor declared by its module", () => {
    const module = {
      actions: defineActions({
        actions: { create: createWorkspace },
        commands: createCommands("workspaces", ["create"])
      }),
      name: "workspaces",
      scopeKinds: ["instance"]
    } as const satisfies ThresholdModule;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'action "workspaces.create" needs permission "workspaces:create", which module "workspaces" does not declare'
    ]);
  });

  it("accepts a route at the module's path, a built-in permission and names that only look reserved", () => {
    const keysAction = defineAction({
      class: "read",
      input: z.null(),
      output: z.null(),
      policy: { permission: "keys:manage" },
      run: async () => ok({ output: null })
    });
    const module = {
      actions: defineActions({
        actions: { keys: keysAction, list: listPages },
        commands: createCommands("constructor", ["keys", "list"])
      }),
      name: "constructor",
      routes: [{ action: "constructor.list", method: "GET", path: "/v1/constructor" }],
      scopeKinds: ["instance"]
    } as const satisfies ThresholdModule;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([]);
  });

  it("reports a module scope kind that the structure does not have", () => {
    const module = defineThresholdModule({ name: "regions", scopeKinds: ["instance", "region"] });

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'module "regions" uses scope kind "region", which the structure does not have'
    ]);
  });

  it("reports an owner for a scope kind the module does not list", () => {
    const module = {
      name: "x",
      owners: { workspace: ownerStore },
      scopeKinds: ["instance"]
    } as const satisfies ThresholdModule;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'module "x" declares the owner of scope kind "workspace", which is not one of its scope kinds'
    ]);
  });

  it("reports a permission at a scope kind the module does not list", () => {
    const module = {
      name: "x",
      permissions: { "x:do": ["workspace"] },
      scopeKinds: ["instance"]
    } as const satisfies ThresholdModule;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'permission "x:do" applies at scope kind "workspace", which module "x" does not list'
    ]);
  });

  it("accepts an owner and a permission at the module's own scope kinds", () => {
    const module = {
      name: "x",
      owners: { workspace: ownerStore },
      permissions: { "x:do": ["workspace"] },
      scopeKinds: ["instance", "workspace"]
    } as const satisfies ThresholdModule;

    expect(checkComposition({ modules: [module], scopeKinds })).toStrictEqual([]);
  });

  it("reports a kind that no module owns", () => {
    expect(checkComposition({ modules: [], scopeKinds })).toStrictEqual([
      'no module declares the owner of scope kind "workspace"'
    ]);
  });
});
