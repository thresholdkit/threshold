import { applyErrorCodes } from "@thresholdkit/domain";
import { hashValue } from "@thresholdkit/migration-protocol";
import { type FailureOutput, type Nullable, type SuccessOutput, nook, ok } from "@thresholdkit/utilities";

import type { ApplyFile, LedgerEntry } from "./applyStore";

// Raise it when a server reads steps differently: the agreements of an older server are then refused.
const AGREEMENT_FORMAT = 1;

type CheckStepsOutput =
  | SuccessOutput<{ agreement: string }>
  | FailureOutput<{ code: typeof applyErrorCodes.stepMismatch; detail: string; id?: number }>;

// Each operation is hashed as it was received, so that a change on the way to here is not applied. The agreement is
// computed from what the two requests of a run have alike, so the server keeps nothing between them. `agreed` is null
// in a dry run, which only answers it.
export const checkSteps = async ({
  agreed,
  file,
  ledger
}: {
  agreed: Nullable<string>;
  file: Pick<ApplyFile, "checksum" | "migration" | "ops">;
  ledger: ReadonlyArray<LedgerEntry>;
}): Promise<CheckStepsOutput> => {
  const hashes = await Promise.all(file.ops.map(({ op }) => hashValue(op)));
  const changed = file.ops.find(({ hash }, index) => hash !== hashes[index]);

  if (changed !== undefined) {
    return nook({
      code: applyErrorCodes.stepMismatch,
      detail: `Step ${changed.id} does not match its hash`,
      id: changed.id
    });
  }

  const agreement = await hashValue({
    checksum: file.checksum,
    format: AGREEMENT_FORMAT,
    hashes,
    migration: file.migration,
    previous: ledger.at(-1) ?? null
  });

  return agreed === null || agreed === agreement
    ? ok({ agreement })
    : nook({
        code: applyErrorCodes.stepMismatch,
        detail: `The migration ${file.migration}, or the catalog before it, is not what was agreed on`
      });
};
