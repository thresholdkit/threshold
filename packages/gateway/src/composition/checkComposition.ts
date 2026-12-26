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
import { repeated } from "../shared/repeated";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { actionErrors } from "./defineAction";
import { reservedNames } from "./reservedNames";

const builtInTracks = ["engine", "gateway"];
const builtInSchemas = [ENGINE_SCHEMA, GATEWAY_SCHEMA];

const isReservedActionName = (action: string) =>
  action.includes(".") && reservedNames.has(action.slice(0, action.indexOf(".")));

const actionsOf = ({ actions = {} }: Module) => Object.values(actions);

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

// A module's routes are under its name, so the name is one plain path segment.
const MODULE_NAME = /^[A-Za-z][\w-]*$/u;

const nameProblems = (name: string): readonly string[] => {
  if (reservedNames.has(name)) {
    return [`module name "${name}" is reserved for the gateway`];
  }

  return MODULE_NAME.test(name) ? [] : [`module name "${name}" is not one plain path segment`];
};

const moduleProblems = (module: Module): readonly string[] => {
  const actions = actionsOf(module);

  return [
    ...nameProblems(module.name),
    ...actions.flatMap((action) =>
      isReservedActionName(action.name) ? [`action "${action.name}" uses a name reserved for the gateway`] : []
    ),
    ...actions.flatMap(({ name: action, summary }) =>
      summary.trim() === "" ? [`action "${action}" has a blank summary`] : []
    ),
    ...actions.flatMap(({ errors, name: action }) => errors.flatMap((error) => errorProblems({ action, error })))
  ];
};

const duplicatesOf = ({ messageOf, names }: { messageOf: (name: string) => string; names: readonly string[] }) =>
  repeated(names).map(messageOf);

// What the types cannot settle. Modules are compared with each other here. A name typed as `string` passes every type
// check, so names are checked again. A list or an `owners` that a condition builds is typed as if it held every branch,
// so a kind can be left without an owner. A module's owner of the instance would replace the gateway's own.
export const checkComposition = ({
  modules,
  scopeKinds
}: {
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
    ...modules.flatMap(moduleProblems)
  ];
};
