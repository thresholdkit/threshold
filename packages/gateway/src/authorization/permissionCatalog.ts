import { unique } from "@thresholdkit/utilities";

import type { Module } from "../composition/defineModule";

import { INSTANCE_KIND } from "../structure/defineStructure";
import { accessPermissions } from "./permissions";

// Permission name to the scope kinds it applies at.
export type PermissionCatalog = ReadonlyMap<string, readonly string[]>;

export const toPermissionCatalog = ({
  modules,
  structure: { membershipKind, scopeKinds }
}: {
  modules: readonly Module[];
  structure: { membershipKind: string; scopeKinds: readonly string[] };
}): PermissionCatalog =>
  new Map([
    ...Object.values(accessPermissions).map((name) => [name, scopeKinds] as const),
    // Roles are made at the instance and at the membership scope, which may be the instance.
    [accessPermissions.rolesManage, unique([INSTANCE_KIND, membershipKind])],
    ...modules.flatMap(({ permissions = {} }) => Object.entries(permissions))
  ]);
