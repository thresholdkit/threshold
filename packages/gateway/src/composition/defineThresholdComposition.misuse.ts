import type { Kysely, Transaction } from "kysely";

import { createCommands } from "@thresholdkit/engine";
import { ok } from "@thresholdkit/utilities";
import { z } from "zod";

import { defineStructure } from "../structure/defineStructure";
import { instanceOnly } from "../structure/instanceOnly";
import {
  createWorkspace,
  listPages,
  lookalikeTenancy,
  noTenancy,
  ownerStore,
  quotaModule,
  regionModule,
  regionTenancy,
  regions,
  workspaceModule,
  workspaceTenancy,
  workspaces
} from "./composition.testUtils";
import { defineAction } from "./defineAction";
// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { defineActions } from "./defineActions";
import { defineThresholdComposition } from "./defineThresholdComposition";
import { defineThresholdModule } from "./defineThresholdModule";

declare const db: Kysely<unknown>;
declare const typedTx: Transaction<{ workspaces: { id: string } }>;

// @ts-expect-error another tenant type
defineThresholdComposition({ modules: [workspaceModule], structure: workspaces, tenancy: regionTenancy });
// @ts-expect-error a tenant type with the same fields and another brand
defineThresholdComposition({ modules: [workspaceModule], structure: workspaces, tenancy: lookalikeTenancy });
// @ts-expect-error a structure with tenants and a tenancy without
defineThresholdComposition({ modules: [workspaceModule], structure: workspaces, tenancy: noTenancy });
// @ts-expect-error a structure without tenants and a tenancy with
defineThresholdComposition({ modules: [], structure: instanceOnly, tenancy: workspaceTenancy });
// @ts-expect-error a module kind the structure does not have
defineThresholdComposition({ modules: [workspaceModule], structure: instanceOnly, tenancy: noTenancy });
// @ts-expect-error one of two module kinds the structure does not have
defineThresholdComposition({ modules: [regionModule], structure: workspaces, tenancy: workspaceTenancy });
// @ts-expect-error nobody stores the workspace owner
defineThresholdComposition({ modules: [quotaModule], structure: workspaces, tenancy: workspaceTenancy });
// @ts-expect-error nobody stores the region owner
defineThresholdComposition({ modules: [workspaceModule], structure: regions, tenancy: regionTenancy });
// @ts-expect-error nobody stores the region owner, beside a module without owners
defineThresholdComposition({ modules: [workspaceModule, quotaModule], structure: regions, tenancy: regionTenancy });
defineThresholdComposition({
  // @ts-expect-error nobody stores the workspace owner, with the module written in place
  modules: [defineThresholdModule({ name: "w", scopeKinds: ["instance", "workspace"] })],
  structure: workspaces,
  tenancy: workspaceTenancy
});

// @ts-expect-error a structure without the instance
defineStructure({
  membershipKind: "workspace",
  resolve: async ({ scope }) => ok({ resolution: { chain: [scope], target: { kind: "instance" } } }),
  scopeKinds: ["workspace"]
});
defineStructure({
  // @ts-expect-error a default scope outside the structure
  defaultScope: { id: "x", kind: "region" },
  membershipKind: "instance",
  resolve: instanceOnly.resolve,
  scopeKinds: ["instance"]
});
// @ts-expect-error a membership kind outside the structure
defineStructure({ membershipKind: "region", resolve: instanceOnly.resolve, scopeKinds: ["instance"] });
defineStructure({
  membershipKind: "instance",
  // @ts-expect-error a chain kind outside the structure
  resolve: async () => ok({ resolution: { chain: [{ id: "x", kind: "region" }], target: { kind: "instance" } } }),
  scopeKinds: ["instance"]
});

// @ts-expect-error a reserved name
defineThresholdModule({ name: "keys", scopeKinds: ["instance"] });
// @ts-expect-error a reserved action prefix
defineThresholdModule({
  actions: defineActions({ actions: { drop: listPages }, commands: createCommands("catalog", ["drop"]) }),
  name: "x",
  scopeKinds: ["instance"]
});
defineThresholdModule({
  name: "x",
  // @ts-expect-error a permission kind outside the module
  permissions: { "x:do": ["workspace"] },
  scopeKinds: ["instance"]
});
// @ts-expect-error an owned kind outside the module
defineThresholdModule({ name: "x", owners: { workspace: ownerStore }, scopeKinds: ["instance"] });
// @ts-expect-error the instance owner is built in
defineThresholdModule({ name: "x", owners: { instance: ownerStore }, scopeKinds: ["instance"] });
defineThresholdModule({
  // @ts-expect-error a policy permission the module misspells
  actions: defineActions({ actions: { create: createWorkspace }, commands: createCommands("x", ["create"]) }),
  name: "x",
  permissions: { "workspaces:craete": ["instance"] },
  scopeKinds: ["instance"]
});
defineThresholdModule({
  actions: defineActions({ actions: { list: listPages }, commands: createCommands("x", ["list"]) }),
  name: "x",
  // @ts-expect-error a route outside the module's path
  routes: [{ action: "x.list", method: "GET", path: "/v1/migrations/x" }],
  scopeKinds: ["instance"]
});
defineThresholdModule({
  actions: defineActions({ actions: { list: listPages }, commands: createCommands("x", ["list"]) }),
  name: "x",
  // @ts-expect-error a route to an unknown action
  routes: [{ action: "x.lst", method: "GET", path: "/v1/x/list" }],
  scopeKinds: ["instance"]
});

// A plain object has the module's shape but not its brand, so the composition refuses it.
defineThresholdComposition({
  // @ts-expect-error a literal module with an otherwise valid shape
  modules: [{ name: "quota", scopeKinds: ["instance"] }],
  structure: instanceOnly,
  tenancy: noTenancy
});
defineThresholdComposition({
  // @ts-expect-error a literal module with a reserved name
  modules: [{ name: "keys", scopeKinds: ["instance"] }],
  structure: instanceOnly,
  tenancy: noTenancy
});
defineAction({
  class: "read",
  input: z.object({ page: z.number() }),
  output: z.object({ id: z.string() }),
  policy: { list: true },
  // @ts-expect-error an output that does not fit the schema
  run: async () => ok({ output: { id: 1 } })
});
export const transferOutsideTransaction = () =>
  // @ts-expect-error a plain connection is not a transaction
  ownerStore.transfer({ from: "key:x", scopeId: "x", to: "key:y", tx: db });
export const transferWithTypedTransaction = () =>
  // @ts-expect-error a handle typed with one module's tables does not cross into another store
  ownerStore.transfer({ from: "key:x", scopeId: "x", to: "key:y", tx: typedTx });
