import { expect, it } from "vite-plus/test";

import { defineThresholdModule } from "../composition/defineThresholdModule";
import { toPermissionCatalog } from "./permissionCatalog";

const module = defineThresholdModule({
  name: "workspaces",
  permissions: { "workspaces:delete": ["instance"] },
  scopeKinds: ["instance", "workspace"]
});

const catalogWith = (membershipKind: string) =>
  Object.fromEntries(
    toPermissionCatalog({
      modules: [module],
      structure: { membershipKind, scopeKinds: ["instance", "workspace", "board"] }
    })
  );

it("applies built-in permissions at every kind, module permissions at their own", () => {
  expect(catalogWith("instance")).toStrictEqual({
    "bindings:manage": ["instance", "workspace", "board"],
    "catalog:migrate": ["instance", "workspace", "board"],
    "catalog:read": ["instance", "workspace", "board"],
    "keys:manage": ["instance", "workspace", "board"],
    "roles:manage": ["instance"],
    "workspaces:delete": ["instance"]
  });
});

it("applies roles:manage at the instance only, where that is the membership kind", () => {
  expect(catalogWith("instance")["roles:manage"]).toStrictEqual(["instance"]);
});

it("applies roles:manage at the membership kind too", () => {
  expect(catalogWith("workspace")["roles:manage"]).toStrictEqual(["instance", "workspace"]);
});
