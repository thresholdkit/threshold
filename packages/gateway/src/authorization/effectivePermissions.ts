import type { PermissionCatalog } from "./permissionCatalog";

import { INSTANCE_KIND, type ScopeChain, type ScopeRef } from "../structure/defineStructure";
import { scopeIdOf } from "../structure/scopeId";

export type BoundRole = { permissions: readonly string[]; scope: ScopeRef };

export const includesScope = ({ scope, scopes }: { scope: ScopeRef; scopes: readonly ScopeRef[] }) =>
  scopes.some((candidate) => candidate.kind === scope.kind && scopeIdOf(candidate) === scopeIdOf(scope));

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
    .filter(({ scope }) => includesScope({ scope, scopes: chain }))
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
