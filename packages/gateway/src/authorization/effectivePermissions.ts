import type { Nullable } from "@thresholdkit/utilities";

import type { PermissionCatalog } from "./permissionCatalog";

import { INSTANCE_KIND, type ScopeChain, type ScopeRef } from "../structure/defineStructure";
import { scopeIdOf } from "../structure/scopeId";

// `ownerScopeId` is the scope that owns the role, or null for a role that any scope can use.
export type BoundRole = { ownerScopeId: Nullable<string>; permissions: readonly string[]; scope: ScopeRef };

const includesScope = ({ scope, scopes }: { scope: ScopeRef; scopes: readonly ScopeRef[] }) =>
  scopes.some((candidate) => candidate.kind === scope.kind && scopeIdOf(candidate) === scopeIdOf(scope));

// The database accepts a binding to another scope's role, so this is what keeps such a role from granting anything.
export const countsInChain = ({ boundRole, chain }: { boundRole: BoundRole; chain: ScopeChain }) =>
  includesScope({ scope: boundRole.scope, scopes: chain }) &&
  (boundRole.ownerScopeId === null || chain.some((scope) => scopeIdOf(scope) === boundRole.ownerScopeId));

export const effectivePermissions = ({
  boundRoles,
  catalog,
  chain,
  ownedScopes
}: {
  boundRoles: readonly BoundRole[];
  catalog: PermissionCatalog;
  chain: ScopeChain;
  ownedScopes: readonly ScopeRef[];
}): ReadonlySet<string> => {
  const granted = boundRoles
    .filter((boundRole) => countsInChain({ boundRole, chain }))
    .flatMap(({ permissions, scope }) => permissions.filter((name) => catalog.get(name)?.includes(scope.kind)));
  // The chain runs from the target outwards, so owning one scope covers every scope before it.
  const coveredKinds = chain
    .slice(0, chain.findLastIndex((scope) => includesScope({ scope, scopes: ownedScopes })) + 1)
    .map(({ kind }) => kind);
  // The instance owner holds every name, including those that apply only at kinds below the instance.
  const ownsInstance = ownedScopes.some(({ kind }) => kind === INSTANCE_KIND);
  const owned = [...catalog].flatMap(([name, kinds]) =>
    ownsInstance || kinds.some((kind) => coveredKinds.includes(kind)) ? [name] : []
  );

  return new Set([...granted, ...owned]);
};
