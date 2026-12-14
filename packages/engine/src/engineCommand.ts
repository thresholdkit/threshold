import type { ApplyRequest } from "@thresholdkit/migration-protocol/apply";
import type { CatalogResponse, LedgerResponse } from "@thresholdkit/migration-protocol/catalog";
import type { FailureOutput, Nullable, SuccessOutput } from "@thresholdkit/shared-utilities/types";

import type { EngineDB } from "./engineDb";

import {
  type TenantAccessMode,
  type TenantIsolation,
  type TenantTransaction,
  tenantAccessModes,
  tenantIsolationLevels
} from "./storagePort";

export const engineCommandTypes = {
  catalogApply: "catalog.apply",
  catalogLedger: "catalog.ledger",
  catalogRead: "catalog.read"
} as const;

export type EngineCommand =
  | { type: typeof engineCommandTypes.catalogRead; version: Nullable<number> }
  | { type: typeof engineCommandTypes.catalogLedger }
  | { type: typeof engineCommandTypes.catalogApply; request: ApplyRequest };

export type ApplyCommand = Extract<EngineCommand, { type: typeof engineCommandTypes.catalogApply }>;
export type RunCommand = Exclude<EngineCommand, ApplyCommand>;

export const catalogReadErrorCodes = {
  versionNotFound: "versionNotFound"
} as const;

export type CommandResult<Command extends RunCommand> = {
  [engineCommandTypes.catalogRead]:
    | SuccessOutput<{ catalog: CatalogResponse }>
    | FailureOutput<{ code: typeof catalogReadErrorCodes.versionNotFound; message: string }>;
  [engineCommandTypes.catalogLedger]: SuccessOutput<{ ledger: LedgerResponse }>;
}[Command["type"]];

export type CommandHandler<Command extends RunCommand> = (a: {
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
  [engineCommandTypes.catalogRead]: {
    accessMode: tenantAccessModes.readOnly,
    isolation: tenantIsolationLevels.repeatableRead
  },
  [engineCommandTypes.catalogLedger]: {
    accessMode: tenantAccessModes.readOnly,
    isolation: tenantIsolationLevels.repeatableRead
  }
};
