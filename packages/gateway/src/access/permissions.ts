import type { UnionOf } from "@thresholdkit/utilities";

export const accessPermissions = {
  bindingsManage: "bindings:manage",
  catalogMigrate: "catalog:migrate",
  catalogRead: "catalog:read",
  keysManage: "keys:manage",
  rolesManage: "roles:manage"
} as const;
export type AccessPermission = UnionOf<typeof accessPermissions>;
