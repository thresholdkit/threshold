import type { ApplyRequest } from "@thresholdkit/migration-protocol/migration/apply";
import type { CatalogResponse, LedgerResponse } from "@thresholdkit/migration-protocol/migration/catalog";
import type { FailureOutput, Nullable, SuccessOutput } from "@thresholdkit/shared-utilities/types";

import type { EngineDB } from "./engineDb";

import { type TenantIsolation, type TenantTransaction, tenantIsolationLevels } from "./storagePort";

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

export type CommandResult<C extends RunCommand> = {
  [engineCommandTypes.catalogRead]:
    | SuccessOutput<{ catalog: CatalogResponse }>
    | FailureOutput<{ code: typeof catalogReadErrorCodes.versionNotFound; message: string }>;
  [engineCommandTypes.catalogLedger]: SuccessOutput<{ ledger: LedgerResponse }>;
}[C["type"]];

export type CommandHandler<C extends RunCommand> = (a: {
  command: C;
  actor: string;
  requestId: string;
  tx: TenantTransaction<EngineDB>;
}) => Promise<CommandResult<C>>;

export type CommandHandlers = {
  [K in RunCommand["type"]]: CommandHandler<Extract<RunCommand, { type: K }>>;
};

// Reads that span several statements take one snapshot; a single-statement read needs none.
export const commandTransactions: Record<RunCommand["type"], { isolation: TenantIsolation; readOnly: boolean }> = {
  [engineCommandTypes.catalogRead]: { isolation: tenantIsolationLevels.repeatableRead, readOnly: true },
  [engineCommandTypes.catalogLedger]: { isolation: tenantIsolationLevels.repeatableRead, readOnly: true }
};
