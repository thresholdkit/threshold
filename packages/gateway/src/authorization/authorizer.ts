import type { Kysely } from "kysely";

import type { Policy } from "../composition/defineAction";
import type { Caller } from "../identity/callerReader";
import type { OwnerReader } from "../ownership/defineOwnerStore";
import type { PermissionCatalog } from "./permissionCatalog";

import { INSTANCE_KIND, type InstanceKind, type ScopeChain, type ScopeRef } from "../structure/defineStructure";
import { scopeIdOf } from "../structure/scopeId";
import { effectivePermissions } from "./effectivePermissions";
import { type ScopeAccess, isAllowed } from "./rules";

export type Authorizer = {
  // Everything the caller holds at the target, for rules that compare sets of permissions.
  accessAt: (a: { caller: Caller; chain: ScopeChain }) => Promise<ScopeAccess>;
  // Looks up owners only when the bindings alone do not answer yes.
  allows: (a: { caller: Caller; chain: ScopeChain; policy: Policy }) => Promise<boolean>;
};

export const createAuthorizer = ({
  catalog,
  db,
  owners
}: {
  catalog: PermissionCatalog;
  db: Kysely<unknown>;
  // Never the instance: the caller already says whether it owns it.
  owners: Readonly<Record<string, OwnerReader> & Partial<Record<InstanceKind, never>>>;
}): Authorizer => {
  const accessOwning = ({
    caller,
    chain,
    ownedScopes
  }: {
    caller: Caller;
    chain: ScopeChain;
    ownedScopes: readonly ScopeRef[];
  }): ScopeAccess => ({
    isOwner: ownedScopes.length > 0,
    permissions: effectivePermissions({ boundRoles: caller.boundRoles, catalog, chain, ownedScopes })
  });

  const ownedScopesOf = async ({ caller, chain }: { caller: Caller; chain: ScopeChain }) => {
    const ownedInstance = caller.ownsInstance ? chain.filter(({ kind }) => kind === INSTANCE_KIND) : [];

    // Owning the instance covers the whole chain, so no other owner can add to it.
    if (ownedInstance.length > 0) {
      return ownedInstance;
    }

    const scopes = chain.filter(({ kind }) => kind !== INSTANCE_KIND);
    const scopeOwners = await Promise.all(
      scopes.map(async (scope) => owners[scope.kind]?.ownerOf({ db, scopeId: scopeIdOf(scope) }))
    );

    return scopes.filter((_scope, index) => scopeOwners[index] === caller.subject);
  };

  const accessAt: Authorizer["accessAt"] = async ({ caller, chain }) =>
    accessOwning({ caller, chain, ownedScopes: await ownedScopesOf({ caller, chain }) });

  return {
    accessAt,
    allows: async ({ caller, chain, policy }) =>
      // Ownership only adds to what bindings grant, so a yes without it is final.
      isAllowed({ access: accessOwning({ caller, chain, ownedScopes: [] }), policy }) ||
      isAllowed({ access: await accessAt({ caller, chain }), policy })
  };
};
