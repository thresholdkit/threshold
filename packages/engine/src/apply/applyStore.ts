import type { ApplyRequest, LedgerResponse, Op } from "@thresholdkit/migration-protocol";
import type { Nullable } from "@thresholdkit/utilities";

import type { CatalogModel } from "../catalog/readCatalogModel";

export type LedgerEntry = LedgerResponse[number];
export type ApplyFile = ApplyRequest["files"][number];

// Bound to one transaction.
export type ApplyStore = {
  tryInstanceGate: () => Promise<boolean>;
  tryCatalogLock: () => Promise<boolean>;
  // Ordered by catalogVersion; its last entry is the head.
  readLedger: () => Promise<ReadonlyArray<LedgerEntry>>;
  // The one ledger insert. The new version starts with what carryFrom holds.
  openVersion: (a: {
    carryFrom: Nullable<number>;
    checksum: string;
    migrationName: string;
    version: number;
  }) => Promise<void>;
  readCatalog: (a: { version: number }) => Promise<CatalogModel>;
  writeOp: (a: { op: Op; version: number }) => Promise<void>;
  // Checks the deferred constraints now, then defers them again.
  settleConstraints: () => Promise<void>;
};
