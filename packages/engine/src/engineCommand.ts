import type { ApplyRequest } from "@thresholdkit/migration-protocol/apply";
import type { CatalogResponse, LedgerResponse } from "@thresholdkit/migration-protocol/catalog";
import type { FailureOutput, Nullable, SuccessOutput, UnionOf } from "@thresholdkit/shared-utilities/types";

import type { EngineDB } from "./engineDb";

import {
  type TenantAccessMode,
  type TenantIsolation,
  type TenantTransaction,
  tenantAccessModes,
  tenantIsolationLevels
} from "./storagePort";

export const commandScopes = { catalog: "catalog" } as const;

export const catalogActions = { apply: "apply", ledger: "ledger", read: "read" } as const;
export type CatalogAction = UnionOf<typeof catalogActions>;

export type ScopedCommandType<Scope extends string, Action extends string> = `${Scope}.${Action}`;
export type CatalogCommandType<Action extends CatalogAction> = ScopedCommandType<typeof commandScopes.catalog, Action>;

export const scopedCommand = <Scope extends string, Action extends string>({
  scope,
  action
}: {
  scope: Scope;
  action: Action;
}): ScopedCommandType<Scope, Action> => `${scope}.${action}`;

export const catalogCommand = <Action extends CatalogAction>(action: Action): CatalogCommandType<Action> =>
  scopedCommand({ action, scope: commandScopes.catalog });

export type ReadCommand = { type: CatalogCommandType<typeof catalogActions.read>; version: Nullable<number> };
export type LedgerCommand = { type: CatalogCommandType<typeof catalogActions.ledger> };
export type ApplyCommand = { type: CatalogCommandType<typeof catalogActions.apply>; request: ApplyRequest };

export type EngineCommand = ReadCommand | LedgerCommand | ApplyCommand;
export type RunCommand = Exclude<EngineCommand, ApplyCommand>;

export const catalogReadErrorCodes = {
  versionNotFound: "versionNotFound"
} as const;

export type CommandResult<Command extends RunCommand> = (Record<
  ReadCommand["type"],
  | SuccessOutput<{ catalog: CatalogResponse }>
  | FailureOutput<{ code: typeof catalogReadErrorCodes.versionNotFound; message: string }>
> &
  Record<LedgerCommand["type"], SuccessOutput<{ ledger: LedgerResponse }>>)[Command["type"]];

export type CommandHandler<Command extends RunCommand> = (commandContext: {
  command: Command;
  actor: string;
  requestId: string;
  tx: TenantTransaction<EngineDB>;
}) => Promise<CommandResult<Command>>;

export type CommandHandlers = {
  [CommandType in RunCommand["type"]]: CommandHandler<Extract<RunCommand, { type: CommandType }>>;
};

// Multi-statement reads need one snapshot.
export const commandTransactions: Record<
  RunCommand["type"],
  { accessMode: TenantAccessMode; isolation: TenantIsolation }
> = {
  [catalogCommand(catalogActions.read)]: {
    accessMode: tenantAccessModes.readOnly,
    isolation: tenantIsolationLevels.repeatableRead
  },
  [catalogCommand(catalogActions.ledger)]: {
    accessMode: tenantAccessModes.readOnly,
    isolation: tenantIsolationLevels.repeatableRead
  }
};
