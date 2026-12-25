// Each composition here must compile.
import { createCommands } from "@thresholdkit/engine";
import { ok } from "@thresholdkit/utilities";
import { z } from "zod";

import { defineRouter } from "../routing/defineRouter";
import { instanceOnly } from "../structure/instanceOnly";
import {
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
import { defineActions } from "./defineActions";
import { type Composition, defineThresholdComposition } from "./defineThresholdComposition";
import { defineThresholdModule } from "./defineThresholdModule";

// Structures with no, one and two kinds beside the instance.
export const none = defineThresholdComposition({ modules: [], structure: instanceOnly, tenancy: noTenancy });
export const one = defineThresholdComposition({
  modules: [workspaceModule, quotaModule],
  structure: workspaces,
  tenancy: workspaceTenancy
});
export const two = defineThresholdComposition({ modules: [regionModule], structure: regions, tenancy: regionTenancy });

// A module without owners, declared apart or in place.
const declared = defineThresholdModule({ name: "quota", scopeKinds: ["instance"] });

export const apart = defineThresholdComposition({ modules: [declared], structure: instanceOnly, tenancy: noTenancy });
export const inPlace = defineThresholdComposition({
  modules: [defineThresholdModule({ name: "quota", scopeKinds: ["instance"] })],
  structure: instanceOnly,
  tenancy: noTenancy
});

// A module with owners and permissions declared in place.
export const owned = defineThresholdComposition({
  modules: [
    defineThresholdModule({
      name: "w",
      owners: { workspace: ownerStore },
      permissions: { "w:do": ["workspace"] },
      scopeKinds: ["instance", "workspace"]
    })
  ],
  structure: workspaces,
  tenancy: workspaceTenancy
});

// An action that asks for a built-in permission, which its module does not declare.
const builtIn = defineActions({
  actions: {
    keys: defineAction({
      class: "read",
      input: z.null(),
      output: z.null(),
      policy: { permission: "keys:manage" },
      run: async () => ok({ output: null }),
      summary: "A test action."
    })
  },
  commands: createCommands("x", ["keys"])
});

export const asksBuiltIn = defineThresholdModule({
  actions: builtIn,
  name: "x",
  router: defineRouter((router) => router.post("/", builtIn.keys)),
  scopeKinds: ["instance"]
});

// The type a server takes holds every composition, whatever its tenant type and scope kinds.
const modulesOf = <TenantRef, Kind extends string>({ modules }: Composition<TenantRef, Kind>) => modules;

export const served = [modulesOf(none), modulesOf(one), modulesOf(two)];
