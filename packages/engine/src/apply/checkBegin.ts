import { applyErrorCodes, compareMigrationNames } from "@thresholdkit/domain";
import {
  type Nullable,
  type FailureOutput,
  type SuccessOutput,
  nook,
  ok,
  type ReadonlyList
} from "@thresholdkit/utilities";

import type { ApplyFile, LedgerEntry } from "./applyStore";

type BeginRefusalCode =
  | typeof applyErrorCodes.alreadyApplied
  | typeof applyErrorCodes.checksumMismatch
  | typeof applyErrorCodes.headMismatch
  | typeof applyErrorCodes.outOfOrder;

type CheckBeginOutput = SuccessOutput | FailureOutput<{ code: BeginRefusalCode; detail: string }>;

const laterEntry = (latest: Nullable<LedgerEntry>, entry: LedgerEntry): LedgerEntry =>
  latest === null || entry.catalogVersion > latest.catalogVersion ? entry : latest;

const lastApplied = (ledger: readonly LedgerEntry[]): Nullable<LedgerEntry> =>
  ledger.reduce<Nullable<LedgerEntry>>(laterEntry, null);

// The ledger and the version are one table, so the head is derived, not read.
export const headOf = (ledger: readonly LedgerEntry[]): Nullable<number> => lastApplied(ledger)?.catalogVersion ?? null;

// The ledger is checked first: a retry after a lost `done` still carries the old expected head.
export const checkBegin = ({
  expectedHeadVersion,
  file,
  ledger
}: {
  expectedHeadVersion: Nullable<number>;
  file: Pick<ApplyFile, "checksum" | "migration">;
  ledger: ReadonlyList<LedgerEntry>;
}): CheckBeginOutput => {
  const applied = ledger.find(({ name }) => name === file.migration);

  if (applied !== undefined) {
    return applied.checksum === file.checksum
      ? nook({ code: applyErrorCodes.alreadyApplied, detail: `Migration ${file.migration} is already applied` })
      : nook({
          code: applyErrorCodes.checksumMismatch,
          detail: `Migration ${file.migration} was applied with different contents`
        });
  }

  const head = headOf(ledger);

  if (expectedHeadVersion !== head) {
    return nook({
      code: applyErrorCodes.headMismatch,
      detail: `The catalog head is ${head ?? "empty"}, but the migration expected ${expectedHeadVersion ?? "empty"}`
    });
  }

  const latest = lastApplied(ledger);

  if (latest !== null && compareMigrationNames({ name: file.migration }, latest) < 0) {
    return nook({
      code: applyErrorCodes.outOfOrder,
      detail: `Migration ${file.migration} sorts before the applied migration ${latest.name}`
    });
  }

  return ok();
};
