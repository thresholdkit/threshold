import { type EngineCommand, catalogCommands } from "@thresholdkit/engine";

import { type ActionClass, actionClasses } from "../composition/actionClasses";
import { type Policy } from "../composition/defineAction";
import { type AccessPermission, accessPermissions } from "./permissions";

export const commandPolicies = {
  [catalogCommands.apply]: { class: actionClasses.operation, policy: { permission: accessPermissions.catalogMigrate } },
  [catalogCommands.ledger]: { class: actionClasses.operation, policy: { permission: accessPermissions.catalogRead } },
  [catalogCommands.read]: { class: actionClasses.operation, policy: { permission: accessPermissions.catalogRead } }
} as const satisfies Record<EngineCommand["type"], { class: ActionClass; policy: Policy<AccessPermission> }>;
