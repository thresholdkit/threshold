import { applyErrorCodes } from "@thresholdkit/domain";
import { hashValue } from "@thresholdkit/migration-protocol";
import { type FailureOutput, type SuccessOutput, nook, ok } from "@thresholdkit/utilities";

import type { ApplyFile } from "./applyStore";

type CheckStepsOutput =
  | SuccessOutput<{ hashes: ReadonlyArray<string> }>
  | FailureOutput<{ code: typeof applyErrorCodes.stepMismatch; detail: string; id: number }>;

// Each operation is hashed as it was received, so that a change on the way to here is not applied.
export const checkSteps = async ({ file }: { file: Pick<ApplyFile, "ops"> }): Promise<CheckStepsOutput> => {
  const hashes = await Promise.all(file.ops.map(({ op }) => hashValue(op)));
  const changed = file.ops.find(({ hash }, index) => hash !== hashes[index]);

  return changed === undefined
    ? ok({ hashes })
    : nook({
        code: applyErrorCodes.stepMismatch,
        detail: `Step ${changed.id} does not match its hash`,
        id: changed.id
      });
};
