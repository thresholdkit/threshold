import { expect, it } from "vite-plus/test";

import { defineModule } from "../composition/defineModule";
import { createPermissions } from "./createPermissions";
import { toPermissionCatalog } from "./permissionCatalog";
import { accessPermissions } from "./permissions";

const workspacePermissions = createPermissions("workspaces", ["delete"]);
const module = defineModule({
  name: "workspaces",
  permissions: { [workspacePermissions.delete]: ["instance"] },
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

it("applies roles:manage at the membership kind too", () => {
  expect(catalogWith("workspace")[accessPermissions.rolesManage]).toStrictEqual(["instance", "workspace"]);
});
