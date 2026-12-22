import type { ThresholdModule } from "../composition/module";

import { accessPermissions } from "../access/permissions";
import { INSTANCE_KIND } from "../structure/structure";

// Permission name to the scope kinds it applies at.
export type PermissionCatalog = ReadonlyMap<string, readonly string[]>;

export const toPermissionCatalog = ({
  modules,
  scopeKinds
}: {
  modules: readonly ThresholdModule[];
  scopeKinds: readonly string[];
}): PermissionCatalog =>
  new Map([
    ...Object.values(accessPermissions).map((name) => [name, scopeKinds] as const),
    [accessPermissions.rolesManage, [INSTANCE_KIND]],
    ...modules.flatMap(({ permissions = {} }) => Object.entries(permissions))
  ]);
