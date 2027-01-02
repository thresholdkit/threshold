import type { ApplyRequest, LedgerResponse } from "@thresholdkit/migration-protocol";
import type { Nullable } from "@thresholdkit/utilities";

export type LedgerEntry = LedgerResponse[number];
export type ApplyFile = ApplyRequest["files"][number];

// Bound to one transaction.
export type ApplyStore = {
  tryInstanceGate: () => Promise<boolean>;
  tryCatalogLock: () => Promise<boolean>;
  // Ordered by catalogVersion; its last entry is the head.
  readLedger: () => Promise<readonly LedgerEntry[]>;
  // The one ledger insert. The new version starts with what carryFrom holds.
  openVersion: (a: {
    carryFrom: Nullable<number>;
    checksum: string;
    migrationName: string;
    version: number;
  }) => Promise<void>;
};
