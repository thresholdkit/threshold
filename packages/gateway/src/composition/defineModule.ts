import type { ComponentDescriptor } from "@thresholdkit/postgres";
import type { CollectedRouter } from "@thresholdkit/routes";
import type {
  FailureOutput,
  SuccessOutput,
  UnionOf,
  Refused,
  Alphanumeric,
  Named,
  Widened,
  ReadonlyList
} from "@thresholdkit/utilities";

import type { AccessPermission } from "../authorization/permissions";
import type { OwnerStore } from "../ownership/defineOwnerStore";
import type { RoutesFit } from "../routing/routesFit";
import type { InstanceKind, ScopeChain } from "../structure/defineStructure";
import type { ActionClass } from "./actionClasses";
import type { RoutedOperation } from "./createRouter";
import type { NamedAction } from "./defineAction";
import type { ReservedPrefix } from "./reservedPrefixes";

import { brandModule, type DefinedModule } from "./definedModule";

export const noticeSeverities = { critical: "critical", info: "info", warning: "warning" } as const;

export type Notice = { at?: Date; code: string; severity: UnionOf<typeof noticeSeverities> };

export type AdmissionCheck = (a: {
  action: string;
  actionClass: ActionClass;
  chain: ScopeChain;
  now: Date;
}) => Promise<
  SuccessOutput<{ notices: ReadonlyList<Notice> }> | FailureOutput<{ notices: ReadonlyList<Notice>; reason: string }>
>;

export type BootCheck = (a: {
  now: Date;
}) => Promise<SuccessOutput<{ warnings: ReadonlyList<string> }> | FailureOutput<{ code: string }>>;

export type Module<
  Name extends string = string,
  Kind extends string = string,
  OwnedKind extends string = string,
  Permission extends string = string,
  Action extends string = string,
  Routed extends string = string,
  Targeted extends string = string
> = {
  // Keyed by short name. An action's full name is its `name`.
  actions?: Readonly<Record<string, NamedAction<Action, NoInfer<Permission> | AccessPermission>>>;
  admission?: AdmissionCheck;
  bootCheck?: BootCheck;
  name: Name;
  owners?: Record<OwnedKind, OwnerStore>;
  permissions?: Record<Permission, ReadonlyList<NoInfer<Kind>>>;
  // Every action has a route here. The gateway mounts it at "/<name>", under the API version.
  router?: CollectedRouter<RoutedOperation, Routed, Targeted>;
  scopeKinds: ReadonlyList<Kind>;
  track?: ComponentDescriptor;
};

// A module's routes are under its name, so the name is one plain path segment.
type PlainName<Name extends string> = Widened<Name> extends true ? true : Named<Name, Alphanumeric | "_" | "-">;

// The id in a request's target comes from a route, so its kind is one of the module's that has ids.
type TargetsFit<Targeted extends string, Kind extends string> =
  Widened<Targeted> extends true
    ? unknown
    : [Extract<Targeted, InstanceKind>] extends [never]
      ? [Exclude<Targeted, Kind>] extends [never]
        ? unknown
        : Refused<`a route takes its target from kind "${Exclude<Targeted, Kind>}", which the module does not list`>
      : Refused<"a route takes its target from the instance, which has no id">;

// One refusal at a time: two intersected refusals would collapse to `never`, and the error would not say why.
type ModuleFits<
  Name extends string,
  Kind extends string,
  OwnedKind extends string,
  Action extends string,
  Routed extends string,
  Targeted extends string
> = [Extract<Action, `${ReservedPrefix}.${string}`>] extends [never]
  ? PlainName<Name> extends true
    ? [Exclude<OwnedKind, Exclude<Kind, InstanceKind>>] extends [never]
      ? unknown extends RoutesFit<Action, Routed>
        ? TargetsFit<Targeted, Kind>
        : RoutesFit<Action, Routed>
      : Refused<"a module owns only its own scope kinds, never the instance">
    : Refused<'a module name is one path segment: a letter, then letters, digits, "_" or "-"'>
  : Refused<"the module name or an action prefix is reserved">;

// The defaults are `never`: with `string`, a module that leaves a field out would claim every name.
// NoInfer keeps the surrounding type, as in an inline `modules: [defineModule(...)]`, from widening them back.
export const defineModule = <
  const Name extends string,
  const Kind extends string,
  OwnedKind extends string = never,
  Permission extends string = never,
  Action extends string = never,
  Routed extends string = never,
  Targeted extends string = never
>(
  module: Module<Name, Kind, OwnedKind, Permission, Action, Routed, Targeted> &
    ModuleFits<Name, Kind, OwnedKind, Action, Routed, Targeted>
): NoInfer<DefinedModule<Name, Kind, OwnedKind, Permission, Action>> => brandModule(module);
