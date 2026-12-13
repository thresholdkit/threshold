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
  | { type: "catalog.read"; version: Nullable<number> }
  | { type: "catalog.ledger" }
  | { type: "catalog.apply"; request: ApplyRequest };

export type ApplyCommand = Extract<EngineCommand, { type: "catalog.apply" }>;
export type RunCommand = Exclude<EngineCommand, ApplyCommand>;

export const catalogReadErrorCodes = {
  versionNotFound: "versionNotFound"
} as const;

export type CommandResult<C extends RunCommand> = {
  "catalog.read":
    | SuccessOutput<{ catalog: CatalogResponse }>
    | FailureOutput<{ code: typeof catalogReadErrorCodes.versionNotFound; message: string }>;
  "catalog.ledger": SuccessOutput<{ ledger: LedgerResponse }>;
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
  "catalog.ledger": { isolation: tenantIsolationLevels.repeatableRead, readOnly: true },
  "catalog.read": { isolation: tenantIsolationLevels.repeatableRead, readOnly: true }
};
