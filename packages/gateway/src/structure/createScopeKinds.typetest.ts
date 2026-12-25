import { ok } from "@thresholdkit/utilities";
import { expectTypeOf } from "vite-plus/test";

import type { DefinedModule } from "../composition/definedModule";

import { createPermissions } from "../authorization/createPermissions";
import { defineThresholdModule } from "../composition/defineThresholdModule";
import { defineOwnerStore } from "../ownership/defineOwnerStore";
import { type ScopeKindOf, createScopeKinds } from "./createScopeKinds";
import { defineStructure, targetKinds } from "./defineStructure";

const scopeKinds = createScopeKinds(["workspace", "board"]);
const pagePermissions = createPermissions("pages", ["create"]);

expectTypeOf<ScopeKindOf<typeof scopeKinds>>().toEqualTypeOf<"board" | "instance" | "workspace">();

const store = defineOwnerStore({
  ownedBy: async () => [],
  ownerOf: async () => null,
  transfer: async () => ok(),
  transferAll: async () => []
});

export const structure = defineStructure({
  membershipKind: scopeKinds.workspace,
  resolve: async ({ scope }) => ok({ resolution: { chain: [scope], target: { kind: targetKinds.instance } } }),
  scopeKinds: scopeKinds.all()
});

expectTypeOf<(typeof structure.scopeKinds)[number]>().toEqualTypeOf<"board" | "instance" | "workspace">();

export const pages = defineThresholdModule({
  name: "pages",
  owners: { [scopeKinds.board]: store },
  permissions: { [pagePermissions.create]: [scopeKinds.instance, scopeKinds.board] },
  scopeKinds: scopeKinds.all()
});

// The computed keys and the members keep their literals in the module.
expectTypeOf(pages).toEqualTypeOf<
  DefinedModule<"pages", "board" | "instance" | "workspace", "board", "pages:create", never>
>();
