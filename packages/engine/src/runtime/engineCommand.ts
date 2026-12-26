import type { ApplyRequest, CatalogResponse, LedgerResponse } from "@thresholdkit/migration-protocol";
import type { FailureOutput, Nullable, SuccessOutput } from "@thresholdkit/utilities";

import type { EngineDB } from "../database/engineDb";

import { createCommands } from "./createCommands";
import {
  type TenantAccessMode,
  type TenantIsolation,
  type TenantTransaction,
  tenantAccessModes,
  tenantIsolationLevels
} from "./storagePort";

export const catalogCommands = createCommands("catalog", ["apply", "ledger", "read"]);

export type ReadCommand = { type: typeof catalogCommands.read; version: Nullable<number> };
export type LedgerCommand = { type: typeof catalogCommands.ledger };
export type ApplyCommand = { type: typeof catalogCommands.apply; request: ApplyRequest };

export type EngineCommand = ReadCommand | LedgerCommand | ApplyCommand;
export type RunCommand = Exclude<EngineCommand, ApplyCommand>;

// A catalog without an applied migration has no version.
export const FIRST_CATALOG_VERSION = 1;

export const catalogReadErrorCodes = {
  versionNotFound: "version_not_found"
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
  [catalogCommands.read]: {
    accessMode: tenantAccessModes.readOnly,
    isolation: tenantIsolationLevels.repeatableRead
  },
  [catalogCommands.ledger]: {
    accessMode: tenantAccessModes.readOnly,
    isolation: tenantIsolationLevels.repeatableRead
  }
};
