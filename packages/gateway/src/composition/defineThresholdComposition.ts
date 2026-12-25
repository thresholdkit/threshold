import type { OwnerStore } from "../ownership/defineOwnerStore";
import type { RouteDefinition } from "../routing/defineRouter";
import type { Refused } from "../shared/refused";
import type { InstanceKind, Structure } from "../structure/defineStructure";
import type { Tenancy } from "../tenancy/defineTenancy";
import type { DefinedModule } from "./definedModule";

import { routesOf } from "../routing/composedRoutes";
import { checkComposition } from "./checkComposition";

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
  modules: readonly DefinedModule[];
  // Every module's routes, with their full paths.
  routes: readonly RouteDefinition[];
  structure: Structure<TenantRef, Kind>;
  tenancy: Tenancy<TenantRef>;
};

export const defineThresholdComposition = <
  StructureRef,
  TenancyRef,
  const Kind extends string,
  const Modules extends readonly DefinedModule[]
>(composition: {
  modules: Modules & ModulesFit<Modules, Kind>;
  structure: Structure<StructureRef, Kind>;
  tenancy: Tenancy<TenancyRef> & SameRef<StructureRef, TenancyRef>;
}): {
  modules: Modules;
  routes: readonly RouteDefinition[];
  structure: Structure<StructureRef, Kind>;
  tenancy: Tenancy<TenancyRef>;
} => {
  const { modules, structure } = composition;
  const problems = checkComposition({ modules, scopeKinds: structure.scopeKinds });

  if (problems.length > 0) {
    throw new TypeError(`The composition is invalid: ${problems.join("; ")}.`);
  }

  return { ...composition, routes: modules.flatMap((module) => routesOf(module)) };
};
