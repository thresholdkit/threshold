import type { ComponentDescriptor } from "@thresholdkit/postgres";
import type { FailureOutput, SuccessOutput, UnionOf } from "@thresholdkit/utilities";

import type { AccessPermission } from "../authorization/permissions";
import type { OwnerStore } from "../ownership/defineOwnerStore";
import type { Refused } from "../shared/refused";
import type { InstanceKind, ScopeChain } from "../structure/defineStructure";
import type { ActionClass, NamedAction } from "./defineAction";
import type { ReservedName } from "./reservedNames";

import { brandModule, type DefinedModule } from "./definedModule";

export const noticeSeverities = { critical: "critical", info: "info", warning: "warning" } as const;

export type Notice = { at?: Date; code: string; severity: UnionOf<typeof noticeSeverities> };

export type AdmissionCheck = (a: {
  action: string;
  actionClass: ActionClass;
  chain: ScopeChain;
  now: Date;
}) => Promise<
  SuccessOutput<{ notices: readonly Notice[] }> | FailureOutput<{ notices: readonly Notice[]; reason: string }>
>;

export type BootCheck = (a: {
  now: Date;
}) => Promise<SuccessOutput<{ warnings: readonly string[] }> | FailureOutput<{ code: string }>>;

export const routeMethods = { get: "GET", post: "POST" } as const;

export type RouteBinding<Name extends string = string, Action extends string = string> = {
  action: Action;
  method: UnionOf<typeof routeMethods>;
  path: `/v1/${Name}` | `/v1/${Name}/${string}`;
};

export type ThresholdModule<
  Name extends string = string,
  Kind extends string = string,
  OwnedKind extends string = string,
  Permission extends string = string,
  Action extends string = string
> = {
  // Keyed by short name. An action's full name is its `name`.
  actions?: Readonly<Record<string, NamedAction<Action, NoInfer<Permission> | AccessPermission>>>;
  admission?: AdmissionCheck;
  bootCheck?: BootCheck;
  name: Name;
  owners?: Record<OwnedKind, OwnerStore>;
  permissions?: Record<Permission, readonly NoInfer<Kind>[]>;
  routes?: readonly RouteBinding<NoInfer<Name>, NoInfer<Action>>[];
  scopeKinds: readonly Kind[];
  track?: ComponentDescriptor;
};

type ModuleFits<Name extends string, Kind extends string, OwnedKind extends string, Action extends string> = [
  Extract<Name, ReservedName> | Extract<Action, `${ReservedName}.${string}`>
] extends [never]
  ? [Exclude<OwnedKind, Exclude<Kind, InstanceKind>>] extends [never]
    ? unknown
    : Refused<"a module owns only its own scope kinds, never the instance">
  : Refused<"the module name or an action prefix is reserved">;

// The defaults are `never`: with `string`, a module that leaves a field out would claim every name.
// NoInfer keeps the surrounding type, as in an inline `modules: [defineThresholdModule(...)]`, from widening them back.
export const defineThresholdModule = <
  const Name extends string,
  const Kind extends string,
  OwnedKind extends string = never,
  Permission extends string = never,
  Action extends string = never
>(
  module: ThresholdModule<Name, Kind, OwnedKind, Permission, Action> & ModuleFits<Name, Kind, OwnedKind, Action>
): NoInfer<DefinedModule<Name, Kind, OwnedKind, Permission, Action>> => brandModule(module);
