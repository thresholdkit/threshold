import type { ApplyRequest, LedgerResponse } from "@thresholdkit/migration-protocol";

export type LedgerEntry = LedgerResponse[number];
export type ApplyFile = ApplyRequest["files"][number];

// Bound to one transaction.
export type ApplyStore = {
  tryInstanceGate: () => Promise<boolean>;
  tryCatalogLock: () => Promise<boolean>;
  // Ordered by catalogVersion; its last entry is the head.
  readLedger: () => Promise<readonly LedgerEntry[]>;
  // The one ledger insert.
  openVersion: (a: { checksum: string; migrationName: string; version: number }) => Promise<void>;
};
