import type { Kysely, Transaction } from "kysely";

import { createCommands } from "@thresholdkit/engine";
import { ok } from "@thresholdkit/utilities";
import { z } from "zod";

import { defineRouter } from "../routing/defineRouter";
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
import { defineComposition } from "./defineComposition";
import { defineModule } from "./defineModule";

const pageQuery = z.object({ page: z.coerce.number() });

declare const db: Kysely<unknown>;
declare const typedTx: Transaction<{ workspaces: { id: string } }>;

// @ts-expect-error another tenant type
defineComposition({ modules: [workspaceModule], structure: workspaces, tenancy: regionTenancy });
// @ts-expect-error a tenant type with the same fields and another brand
defineComposition({ modules: [workspaceModule], structure: workspaces, tenancy: lookalikeTenancy });
// @ts-expect-error a structure with tenants and a tenancy without
defineComposition({ modules: [workspaceModule], structure: workspaces, tenancy: noTenancy });
// @ts-expect-error a structure without tenants and a tenancy with
defineComposition({ modules: [], structure: instanceOnly, tenancy: workspaceTenancy });
// @ts-expect-error a module kind the structure does not have
defineComposition({ modules: [workspaceModule], structure: instanceOnly, tenancy: noTenancy });
// @ts-expect-error one of two module kinds the structure does not have
defineComposition({ modules: [regionModule], structure: workspaces, tenancy: workspaceTenancy });
// @ts-expect-error nobody stores the workspace owner
defineComposition({ modules: [quotaModule], structure: workspaces, tenancy: workspaceTenancy });
// @ts-expect-error nobody stores the region owner
defineComposition({ modules: [workspaceModule], structure: regions, tenancy: regionTenancy });
// @ts-expect-error nobody stores the region owner, beside a module without owners
defineComposition({ modules: [workspaceModule, quotaModule], structure: regions, tenancy: regionTenancy });
defineComposition({
  // @ts-expect-error nobody stores the workspace owner, with the module written in place
  modules: [defineModule({ name: "w", scopeKinds: ["instance", "workspace"] })],
  structure: workspaces,
  tenancy: workspaceTenancy
});

// What is built apart and passed on is refused like what is written in place.
const builtApart = { name: "x", scopeKinds: ["instance", "region"] };
defineComposition({
  // @ts-expect-error a kind the structure does not have, with the module's fields built apart
  modules: [defineModule(builtApart)],
  structure: instanceOnly,
  tenancy: noTenancy
});
const ownedOutside = { name: "x", owners: { workspace: ownerStore }, scopeKinds: ["instance"] } as const;
// @ts-expect-error an owned kind outside the module, with its fields built apart
defineModule(ownedOutside);
const ownedInstance = { name: "x", owners: { instance: ownerStore }, scopeKinds: ["instance"] } as const;
// @ts-expect-error the instance owner, with its fields built apart
defineModule(ownedInstance);
export const ownerMap: Record<string, typeof ownerStore> = { instance: ownerStore };
// @ts-expect-error an owners map typed by `string`
defineModule({ name: "x", owners: ownerMap, scopeKinds: ["instance"] });
const appliesOutside = { "x:do": ["workspace"] } as const;
// @ts-expect-error a permission kind outside the module, with the permissions built apart
defineModule({ name: "x", permissions: appliesOutside, scopeKinds: ["instance"] });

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
defineModule({ name: "keys", scopeKinds: ["instance"] });
const catalogActions = defineActions({ actions: { drop: listPages }, commands: createCommands("catalog", ["drop"]) });
const catalogRouter = defineRouter((router) => router.get("/", catalogActions.drop, { query: pageQuery }));

// @ts-expect-error a reserved action prefix
defineModule({ actions: catalogActions, name: "x", router: catalogRouter, scopeKinds: ["instance"] });
defineModule({
  name: "x",
  // @ts-expect-error a permission kind outside the module
  permissions: { "x:do": ["workspace"] },
  scopeKinds: ["instance"]
});
// @ts-expect-error an owned kind outside the module
defineModule({ name: "x", owners: { workspace: ownerStore }, scopeKinds: ["instance"] });
// @ts-expect-error the instance owner is built in
defineModule({ name: "x", owners: { instance: ownerStore }, scopeKinds: ["instance"] });
const misspelledActions = defineActions({
  actions: { create: createWorkspace },
  commands: createCommands("x", ["create"])
});
defineModule({
  // @ts-expect-error a policy permission the module misspells
  actions: misspelledActions,
  name: "x",
  permissions: { "workspaces:craete": ["instance"] },
  router: defineRouter((router) => router.post("/", misspelledActions.create)),
  scopeKinds: ["instance"]
});

// A plain object has the module's shape but not its brand, so the composition refuses it.
defineComposition({
  // @ts-expect-error a literal module with an otherwise valid shape
  modules: [{ name: "quota", scopeKinds: ["instance"] }],
  structure: instanceOnly,
  tenancy: noTenancy
});
defineComposition({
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
  run: async () => ok({ output: { id: 1 } }),
  summary: "A test action."
});
export const transferOutsideTransaction = () =>
  // @ts-expect-error a plain connection is not a transaction
  ownerStore.transfer({ from: "key:x", scopeId: "x", to: "key:y", tx: db });
export const transferWithTypedTransaction = () =>
  // @ts-expect-error a handle typed with one module's tables does not cross into another store
  ownerStore.transfer({ from: "key:x", scopeId: "x", to: "key:y", tx: typedTx });
