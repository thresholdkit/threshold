import type { Kysely } from "kysely";

import type { Subject } from "../identity/subject";
import type { OwnerReader } from "../ownership/defineOwnerStore";
import type { ScopeChain } from "../structure/defineStructure";
import type { PermissionCatalog } from "./permissionCatalog";
import type { ScopeAccess } from "./rules";

import { scopeIdOf } from "../structure/scopeId";
import { type BoundRole, effectivePermissions } from "./effectivePermissions";

export type BindingReader = {
  // Every binding of the subject, whatever its scope.
  boundRolesOf: (a: { db: Kysely<unknown>; subject: Subject }) => Promise<readonly BoundRole[]>;
};

export type Authorizer = { accessAt: (a: { chain: ScopeChain; principal: Subject }) => Promise<ScopeAccess> };

export const createAuthorizer = ({
  bindings,
  catalog,
  db,
  owners
}: {
  bindings: BindingReader;
  catalog: PermissionCatalog;
  db: Kysely<unknown>;
  owners: Readonly<Record<string, OwnerReader>>;
}): Authorizer => ({
  accessAt: async ({ chain, principal }) => {
    const [boundRoles, chainOwners] = await Promise.all([
      bindings.boundRolesOf({ db, subject: principal }),
      Promise.all(chain.map(async (scope) => owners[scope.kind]?.ownerOf({ db, scopeId: scopeIdOf(scope) })))
    ]);
    const ownedScopes = chain.filter((_scope, index) => chainOwners[index] === principal);

    return {
      isOwner: ownedScopes.length > 0,
      permissions: effectivePermissions({ boundRoles, catalog, chain, ownedScopes })
    };
  }
});
