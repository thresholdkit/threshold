import { expect, it } from "vite-plus/test";

import { defineThresholdModule } from "../composition/defineThresholdModule";
import { toPermissionCatalog } from "./permissionCatalog";

it("applies built-in permissions at every kind, roles:manage at the instance, module permissions at their own", () => {
  const module = defineThresholdModule({
    name: "workspaces",
    permissions: { "workspaces:delete": ["instance"] },
    scopeKinds: ["instance", "workspace"]
  });

  const catalog = toPermissionCatalog({ modules: [module], scopeKinds: ["instance", "workspace"] });

  expect(Object.fromEntries(catalog)).toStrictEqual({
    "bindings:manage": ["instance", "workspace"],
    "catalog:migrate": ["instance", "workspace"],
    "catalog:read": ["instance", "workspace"],
    "keys:manage": ["instance", "workspace"],
    "roles:manage": ["instance"],
    "workspaces:delete": ["instance"]
  });
});
