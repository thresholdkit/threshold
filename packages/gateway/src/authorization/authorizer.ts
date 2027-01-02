import type { ReadonlyList } from "@thresholdkit/utilities";
import type { Kysely } from "kysely";

import { P, match } from "ts-pattern";

import type { Policy } from "../composition/defineAction";
import type { Composition } from "../composition/defineComposition";
import type { Module } from "../composition/defineModule";
import type { Caller } from "../identity/callerReader";
import type { OwnerReader } from "../ownership/defineOwnerStore";

import { INSTANCE_KIND, type InstanceKind, type ScopeChain, type ScopeRef } from "../structure/defineStructure";
import { scopeIdOf } from "../structure/scopeId";
import { countsInChain, effectivePermissions } from "./effectivePermissions";
import { type PermissionCatalog, toPermissionCatalog } from "./permissionCatalog";
import { type ScopeAccess, isAllowed } from "./rules";

export type Authorizer = {
  // What the caller holds through its bindings and by owning `ownedScopes`. It asks no owner store.
  accessOwning: (a: { caller: Caller; chain: ScopeChain; ownedScopes: ReadonlyList<ScopeRef> }) => ScopeAccess;
  // Everything the caller holds at the target, for rules that compare sets of permissions.
  accessAt: (a: { caller: Caller; chain: ScopeChain }) => Promise<ScopeAccess>;
  // Looks up owners only when the bindings alone do not answer yes. An open policy passes any caller at the instance,
  // and below it only a caller with a binding that counts in the chain, or ownership of a scope in it.
  // `access` is this caller's at this chain: one that loads once lets the work that follows reuse the owner lookups.
  allows: (a: {
    access?: () => Promise<ScopeAccess>;
    caller: Caller;
    chain: ScopeChain;
    policy: Policy;
  }) => Promise<boolean>;
};

export const defineAuthorizer = ({
  catalog,
  db,
  owners
}: {
  catalog: PermissionCatalog;
  db: Kysely<unknown>;
  // Never the instance: the caller already says whether it owns it.
  owners: Readonly<Record<string, OwnerReader> & Partial<Record<InstanceKind, never>>>;
}): Authorizer => {
  const accessOwning: Authorizer["accessOwning"] = ({ caller, chain, ownedScopes }) => ({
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

  const isRelated = async ({
    access,
    caller,
    chain
  }: {
    access: () => Promise<ScopeAccess>;
    caller: Caller;
    chain: ScopeChain;
  }) => {
    if (chain[0].kind === INSTANCE_KIND || caller.boundRoles.some((boundRole) => countsInChain({ boundRole, chain }))) {
      return true;
    }

    const { isOwner } = await access();

    return isOwner;
  };

  return {
    accessAt,
    accessOwning,
    allows: async ({ access = () => accessAt({ caller, chain }), caller, chain, policy }) =>
      match(policy)
        .with({ list: true }, () => isRelated({ access, caller, chain }))
        .with(
          { permission: P.string },
          { owner: true },
          async (restricted) =>
            // Ownership only adds to what bindings grant, so a yes without it is final.
            isAllowed({ access: accessOwning({ caller, chain, ownedScopes: [] }), policy: restricted }) ||
            isAllowed({ access: await access(), policy: restricted })
        )
        .exhaustive()
  };
};

export const toOwnerStores = (modules: readonly Module[]) =>
  Object.fromEntries(modules.flatMap(({ owners = {} }) => Object.entries(owners)));

export const defineComposedAuthorizer = <TenantRef, Kind extends string>({
  composition: { modules, structure },
  db,
  // A caller that needs the catalog itself passes it in, so it is built once.
  catalog = toPermissionCatalog({ modules, structure })
}: {
  composition: Pick<Composition<TenantRef, Kind>, "modules" | "structure">;
  db: Kysely<unknown>;
  catalog?: PermissionCatalog;
}) =>
  defineAuthorizer({
    catalog,
    db,
    owners: toOwnerStores(modules)
  });
