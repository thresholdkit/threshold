import { ENGINE_SCHEMA } from "@thresholdkit/engine";

import type { Module } from "./defineModule";

import { accessErrors } from "../access/accessErrors";
import { accessPermissions } from "../authorization/permissions";
import { ruleErrors } from "../authorization/rules";
import { GATEWAY_SCHEMA } from "../database/gatewaySchema";
import { type ActionError, type ErrorDefinition } from "../errors/defineErrors";
import { ownershipErrors } from "../ownership/defineOwnerStore";
import { commandErrors } from "../requests/commandErrors";
import { gateErrors } from "../requests/gateErrors";
import { isNameableKind } from "../requests/targetScope";
import { paramNameProblems, routeNamesOf, routingProblems } from "../routing/checkRoutes";
import { repeated } from "../shared/repeated";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { actionErrors } from "./defineAction";
import { reservedNames } from "./reservedNames";

const builtInTracks = ["engine", "gateway"];
const builtInSchemas = [ENGINE_SCHEMA, GATEWAY_SCHEMA];
const builtInPermissions: ReadonlySet<string> = new Set(Object.values(accessPermissions));

const isReservedActionName = (action: string) =>
  action.includes(".") && reservedNames.has(action.slice(0, action.indexOf(".")));

const isPermissionDeclared = ({ module, permission }: { module: Module; permission: string }) =>
  builtInPermissions.has(permission) || Object.hasOwn(module.permissions ?? {}, permission);

const actionsOf = ({ actions = {} }: Module) => Object.values(actions);

const scopeKindProblems = ({ module, scopeKinds }: { module: Module; scopeKinds: readonly string[] }) =>
  module.scopeKinds.flatMap((kind) =>
    !scopeKinds.includes(kind)
      ? [`module "${module.name}" uses scope kind "${kind}", which the structure does not have`]
      : []
  );

// The instance owner has its own message, so it is not repeated here.
const ownerKindProblems = (module: Module) =>
  Object.keys(module.owners ?? {}).flatMap((kind) =>
    kind !== INSTANCE_KIND && !module.scopeKinds.includes(kind)
      ? [`module "${module.name}" declares the owner of scope kind "${kind}", which is not one of its scope kinds`]
      : []
  );

const permissionKindProblems = (module: Module) =>
  Object.entries(module.permissions ?? {}).flatMap(([permission, kinds]) =>
    kinds.flatMap((kind) =>
      !module.scopeKinds.includes(kind)
        ? [`permission "${permission}" applies at scope kind "${kind}", which module "${module.name}" does not list`]
        : []
    )
  );

const SNAKE_CASE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/u;

const errorProblems = ({ action, error: { code, summary } }: { action: string; error: ActionError }) => [
  ...(SNAKE_CASE.test(code) ? [] : [`action "${action}" has an error code "${code}" that is not snake_case`]),
  ...(summary.trim() === "" ? [`action "${action}" has error "${code}" with a blank summary`] : [])
];

const builtInErrors: readonly ErrorDefinition[] = [
  accessErrors,
  actionErrors,
  commandErrors,
  gateErrors,
  ownershipErrors,
  ruleErrors
].flatMap((errors): readonly ErrorDefinition[] => errors.all());

// A code means one thing: two declarations of it must agree. The gateway's own count too.
const conflictingCodes = (errors: readonly ErrorDefinition[]) => {
  const meanings = new Map(errors.map(({ code, status, summary }) => [JSON.stringify([code, status, summary]), code]));

  return repeated([...meanings.values()]);
};

const moduleProblems = ({
  module,
  scopeKinds
}: {
  module: Module;
  scopeKinds: readonly string[];
}): readonly string[] => {
  const { name } = module;
  const actions = actionsOf(module);

  return [
    ...(reservedNames.has(name) ? [`module name "${name}" is reserved for the gateway`] : []),
    ...actions.flatMap((action) =>
      isReservedActionName(action.name) ? [`action "${action.name}" uses a name reserved for the gateway`] : []
    ),
    ...actions.flatMap(({ name: action, summary }) =>
      summary.trim() === "" ? [`action "${action}" has a blank summary`] : []
    ),
    ...actions.flatMap(({ errors, name: action }) => errors.flatMap((error) => errorProblems({ action, error }))),
    ...routingProblems(module),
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
  builtIn = [],
  modules,
  scopeKinds
}: {
  // The gateway's own sets of actions. Their names are the reserved ones, so only their routes are checked.
  builtIn?: readonly Module[];
  modules: readonly Module[];
  scopeKinds: readonly string[];
}): readonly string[] => {
  const ownedKinds = modules.flatMap(({ owners = {} }) => Object.keys(owners));
  const moduleOwnedKinds = ownedKinds.filter((kind) => kind !== INSTANCE_KIND);
  const instanceClash = ownedKinds.includes(INSTANCE_KIND)
    ? [`a module declares the owner of scope kind "${INSTANCE_KIND}", which the gateway already owns`]
    : [];
  const declaredErrors = modules.flatMap((module) => actionsOf(module).flatMap(({ errors }) => errors));
  const duplicates = [
    ...conflictingCodes([...builtInErrors, ...declaredErrors]).map(
      (code) => `error "${code}" is declared with different statuses or summaries`
    ),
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
      names: routeNamesOf([...builtIn, ...modules])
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
    ...paramNameProblems([...builtIn, ...modules]),
    ...builtIn.flatMap(routingProblems),
    ...unowned.map((kind) => `no module declares the owner of scope kind "${kind}"`),
    ...modules.flatMap((module) => moduleProblems({ module, scopeKinds }))
  ];
};
