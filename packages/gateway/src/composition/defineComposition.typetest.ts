// Each composition here must compile.
import { ok, createCommands } from "@thresholdkit/utilities";
import { z } from "zod";

import { accessPermissions } from "../authorization/permissions";
import { instanceOnly } from "../structure/instanceOnly";
import { actionClasses } from "./actionClasses";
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
import { createRouter } from "./createRouter";
import { defineAction } from "./defineAction";
import { defineActions } from "./defineActions";
import { type Composition, defineComposition } from "./defineComposition";
import { defineModule } from "./defineModule";

// Structures with no, one and two kinds beside the instance.
export const none = defineComposition({ modules: [], structure: instanceOnly, tenancy: noTenancy });
export const one = defineComposition({
  modules: [workspaceModule, quotaModule],
  structure: workspaces,
  tenancy: workspaceTenancy
});
export const two = defineComposition({ modules: [regionModule], structure: regions, tenancy: regionTenancy });

// A module without owners, declared apart or in place.
const declared = defineModule({ name: "quota", scopeKinds: ["instance"] });

export const apart = defineComposition({ modules: [declared], structure: instanceOnly, tenancy: noTenancy });
export const inPlace = defineComposition({
  modules: [defineModule({ name: "quota", scopeKinds: ["instance"] })],
  structure: instanceOnly,
  tenancy: noTenancy
});

// A module with owners and permissions declared in place.
export const owned = defineComposition({
  modules: [
    defineModule({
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
      class: actionClasses.read,
      input: z.null(),
      output: z.null(),
      policy: { permission: accessPermissions.keysManage },
      run: async () => ok({ output: null }),
      summary: "A test action."
    })
  },
  commands: createCommands("x", ["keys"])
});

export const asksBuiltIn = defineModule({
  actions: builtIn,
  name: "x",
  router: createRouter((router) => router.post("/", builtIn.keys)),
  scopeKinds: ["instance"]
});

// The type a server takes holds every composition, whatever its tenant type and scope kinds.
const modulesOf = <TenantRef, Kind extends string>({ modules }: Composition<TenantRef, Kind>) => modules;

export const served = [modulesOf(none), modulesOf(one), modulesOf(two)];
