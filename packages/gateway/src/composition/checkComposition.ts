import { ENGINE_SCHEMA } from "@thresholdkit/engine";
import { unique } from "@thresholdkit/utilities";

import type { ThresholdModule } from "./defineThresholdModule";

import { accessPermissions } from "../authorization/permissions";
import { GATEWAY_SCHEMA } from "../database/gatewaySchema";
import { isNameableKind } from "../requests/targetScope";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { reservedNames } from "./reservedNames";

const builtInTracks = ["engine", "gateway"];
const builtInSchemas = [ENGINE_SCHEMA, GATEWAY_SCHEMA];
const builtInPermissions: ReadonlySet<string> = new Set(Object.values(accessPermissions));

const repeated = (names: readonly string[]) => unique(names.filter((name, index) => names.indexOf(name) !== index));

const isReservedActionName = (action: string) =>
  action.includes(".") && reservedNames.has(action.slice(0, action.indexOf(".")));

const isWithinModulePath = ({ name, path }: { name: string; path: string }) =>
  path === `/v1/${name}` || path.startsWith(`/v1/${name}/`);

const isPermissionDeclared = ({ module, permission }: { module: ThresholdModule; permission: string }) =>
  builtInPermissions.has(permission) || Object.hasOwn(module.permissions ?? {}, permission);

const actionsOf = ({ actions = {} }: ThresholdModule) => Object.values(actions);

const scopeKindProblems = ({ module, scopeKinds }: { module: ThresholdModule; scopeKinds: readonly string[] }) =>
  module.scopeKinds.flatMap((kind) =>
    !scopeKinds.includes(kind)
      ? [`module "${module.name}" uses scope kind "${kind}", which the structure does not have`]
      : []
  );

// The instance owner has its own message, so it is not repeated here.
const ownerKindProblems = (module: ThresholdModule) =>
  Object.keys(module.owners ?? {}).flatMap((kind) =>
    kind !== INSTANCE_KIND && !module.scopeKinds.includes(kind)
      ? [`module "${module.name}" declares the owner of scope kind "${kind}", which is not one of its scope kinds`]
      : []
  );

const permissionKindProblems = (module: ThresholdModule) =>
  Object.entries(module.permissions ?? {}).flatMap(([permission, kinds]) =>
    kinds.flatMap((kind) =>
      !module.scopeKinds.includes(kind)
        ? [`permission "${permission}" applies at scope kind "${kind}", which module "${module.name}" does not list`]
        : []
    )
  );

const moduleProblems = ({
  module,
  scopeKinds
}: {
  module: ThresholdModule;
  scopeKinds: readonly string[];
}): readonly string[] => {
  const { name, routes = [] } = module;
  const actions = actionsOf(module);
  const actionNames: ReadonlySet<string> = new Set(actions.map((action) => action.name));

  return [
    ...(reservedNames.has(name) ? [`module name "${name}" is reserved for the gateway`] : []),
    ...actions.flatMap((action) =>
      isReservedActionName(action.name) ? [`action "${action.name}" uses a name reserved for the gateway`] : []
    ),
    ...routes.flatMap(({ method, path }) =>
      isWithinModulePath({ name, path })
        ? []
        : [`route "${method} ${path}" of module "${name}" is outside "/v1/${name}"`]
    ),
    ...routes.flatMap(({ action, method, path }) =>
      actionNames.has(action)
        ? []
        : [`route "${method} ${path}" uses action "${action}", which module "${name}" does not declare`]
    ),
    ...actions.flatMap(({ name: action, policy }) =>
      "permission" in policy && !isPermissionDeclared({ module, permission: policy.permission })
        ? [`action "${action}" needs permission "${policy.permission}", which module "${name}" does not declare`]
        : []
    ),
    ...scopeKindProblems({ module, scopeKinds }),
    ...ownerKindProblems(module),
    ...permissionKindProblems(module)
  ];
};

const duplicatesOf = ({ messageOf, names }: { messageOf: (name: string) => string; names: readonly string[] }) =>
  repeated(names).map(messageOf);

// Load-time checks repeat type rules, because a value can leave the types' reach: a spread copy keeps the
// module brand while its literal names widen to `string`, and a `string` name passes every type check.
// Names shared by two modules are checked here too, since the types cannot compare modules with each other.
export const checkComposition = ({
  modules,
  scopeKinds
}: {
  modules: readonly ThresholdModule[];
  scopeKinds: readonly string[];
}): readonly string[] => {
  const ownedKinds = modules.flatMap(({ owners = {} }) => Object.keys(owners));
  const moduleOwnedKinds = ownedKinds.filter((kind) => kind !== INSTANCE_KIND);
  const instanceClash = ownedKinds.includes(INSTANCE_KIND)
    ? [`a module declares the owner of scope kind "${INSTANCE_KIND}", which the gateway already owns`]
    : [];
  const duplicates = [
    ...duplicatesOf({
      messageOf: (name) => `more than one action is named "${name}"`,
      names: modules.flatMap((module) => actionsOf(module).map(({ name }) => name))
    }),
    ...duplicatesOf({
      messageOf: (name) => `more than one module is named "${name}"`,
      names: modules.map(({ name }) => name)
    }),
    ...duplicatesOf({
      messageOf: (kind) => `more than one module declares the owner of scope kind "${kind}"`,
      names: moduleOwnedKinds
    }),
    ...instanceClash,
    ...duplicatesOf({
      messageOf: (name) => `more than one permission is named "${name}"`,
      names: [
        ...Object.values(accessPermissions),
        ...modules.flatMap(({ permissions = {} }) => Object.keys(permissions))
      ]
    }),
    ...duplicatesOf({
      messageOf: (route) => `more than one route is declared for "${route}"`,
      names: modules.flatMap(({ routes = [] }) => routes.map(({ method, path }) => `${method} ${path}`))
    }),
    ...duplicatesOf({
      messageOf: (name) => `more than one migration track is named "${name}"`,
      names: [...builtInTracks, ...modules.flatMap(({ track }) => track?.name ?? [])]
    }),
    ...duplicatesOf({
      messageOf: (schema) => `more than one migration track uses the database schema "${schema}"`,
      names: [...builtInSchemas, ...modules.flatMap(({ track }) => track?.schema ?? [])]
    })
  ];
  const unowned = scopeKinds.filter((kind) => kind !== INSTANCE_KIND && !ownedKinds.includes(kind));

  // Writes that lock the owners of several scopes take them in this order, outermost first.
  const orderProblems =
    scopeKinds[0] === INSTANCE_KIND ? [] : [`the structure must list scope kind "${INSTANCE_KIND}" first`];

  const unnameable = scopeKinds.filter((kind) => !isNameableKind(kind));

  return [
    ...orderProblems,
    ...unnameable.map((kind) => `the structure has scope kind "${kind}", which no request can name`),
    ...duplicates,
    ...unowned.map((kind) => `no module declares the owner of scope kind "${kind}"`),
    ...modules.flatMap((module) => moduleProblems({ module, scopeKinds }))
  ];
};
