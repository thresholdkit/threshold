import type { ComponentDescriptor } from "@thresholdkit/postgres";
import type { Refused } from "@thresholdkit/utilities";

import type { OwnerStore } from "../ownership/defineOwnerStore";
import type { InstanceKind, Structure } from "../structure/defineStructure";
import type { Tenancy } from "../tenancy/defineTenancy";
import type { DefinedModule } from "./definedModule";

import { type AccessActions, defineAccessActions } from "../access/accessActions";
import { toOwnerStores } from "../authorization/authorizer";
import { toPermissionCatalog } from "../authorization/permissionCatalog";
import { catalogOperations } from "../routing/catalogOperations";
import { composeRouter } from "../routing/composedRoutes";
import { defineRootApi, type RootApi } from "../routing/defineRootApi";
import { checkComposition } from "./checkComposition";
import { tracksOf } from "./tracksOf";

type Equals<Left, Right> =
  (<Probe>() => Probe extends Left ? 1 : 2) extends <Probe>() => Probe extends Right ? 1 : 2 ? true : false;

type SameRef<StructureRef, TenancyRef> =
  Equals<StructureRef, TenancyRef> extends true
    ? unknown
    : Refused<"the structure and the tenancy use different tenant references">;

type KindOf<Module> = Module extends { scopeKinds: readonly (infer Kind)[] } ? Kind : never;
type OwnedKindOf<Module> = Module extends { owners?: Record<infer Owned extends string, OwnerStore> } ? Owned : never;

type ModulesFit<Modules extends readonly DefinedModule[], Kind extends string> = [
  Exclude<KindOf<Modules[number]>, Kind>
] extends [never]
  ? [Exclude<Kind, InstanceKind | OwnedKindOf<Modules[number]>>] extends [never]
    ? unknown
    : Refused<"no module declares the owner of one of the structure's scope kinds">
  : Refused<"a module uses a scope kind the structure does not have">;

export type Composition<TenantRef, Kind extends string> = {
  // The gateway's own actions on keys, roles, role bindings and ownership.
  access: AccessActions;
  modules: readonly DefinedModule[];
  // The routes that every server has, whatever its modules are, which run the actions of `access`.
  rootApi: RootApi;
  // Every route of the server, with its full path: the root API, then the routes of the modules.
  router: ReturnType<typeof composeRouter>;
  structure: Structure<TenantRef, Kind>;
  tenancy: Tenancy<TenantRef>;
  // The migration tracks of the engine, the gateway and the modules, in the order they run.
  tracks: readonly ComponentDescriptor[];
};

export const defineComposition = <
  StructureRef,
  TenancyRef,
  const Kind extends string,
  const Modules extends readonly DefinedModule[]
>(composition: {
  modules: Modules & ModulesFit<Modules, Kind>;
  structure: Structure<StructureRef, Kind>;
  tenancy: Tenancy<TenancyRef> & SameRef<StructureRef, TenancyRef>;
}): {
  access: AccessActions;
  modules: Modules;
  rootApi: RootApi;
  router: ReturnType<typeof composeRouter>;
  structure: Structure<StructureRef, Kind>;
  tenancy: Tenancy<TenancyRef>;
  tracks: readonly ComponentDescriptor[];
} => {
  const { modules, structure } = composition;
  const access = defineAccessActions({
    catalog: toPermissionCatalog({ modules, structure }),
    membershipKind: structure.membershipKind,
    owners: toOwnerStores(modules),
    scopeKinds: structure.scopeKinds
  });
  // Each name is written out, so that one without its action or command does not compile.
  const rootApi = defineRootApi({
    bindings: { grant: access.bindings.grant, list: access.bindings.list, revoke: access.bindings.revoke },
    catalog: { apply: catalogOperations.apply, ledger: catalogOperations.ledger, read: catalogOperations.read },
    keys: { create: access.keys.create, list: access.keys.list, revoke: access.keys.revoke },
    ownership: { transfer: access.ownership.transfer },
    roles: { create: access.roles.create, delete: access.roles.delete, list: access.roles.list }
  });
  const problems = checkComposition({ modules, scopeKinds: structure.scopeKinds });

  if (problems.length > 0) {
    throw new TypeError(`The composition is invalid: ${problems.join("; ")}.`);
  }

  return { ...composition, access, rootApi, router: composeRouter({ modules, rootApi }), tracks: tracksOf(modules) };
};
