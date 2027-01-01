import type { MaintenanceDb } from "@thresholdkit/postgres";

import { type bootstrapOutcomes, bootstrapOwner } from "@thresholdkit/gateway";
import { type FailureOutput, type Nullable, nook, ok, type SuccessOutput, type UnionOf } from "@thresholdkit/utilities";

import { bootRefusals } from "./bootRefusals";
import { writeSecretFile } from "./secretFile";

type CreateFirstOwnerResult =
  | SuccessOutput<{ outcome: Nullable<UnionOf<typeof bootstrapOutcomes>> }>
  | FailureOutput<{ cause: unknown; code: typeof bootRefusals.keyNotWritten }>;

// Creates the first owner and writes its key to `keyFile`. Nothing is written when the instance has an owner. The
// outcome is null when the answer failed.
export const createFirstOwner = async ({
  db,
  keyFile
}: {
  db: MaintenanceDb;
  keyFile: string;
}): Promise<CreateFirstOwnerResult> => {
  const writeFailures: unknown[] = [];

  try {
    const answer = await bootstrapOwner({
      db,
      deliver: async (key) => {
        try {
          await writeSecretFile({ content: key, path: keyFile });
        } catch (error) {
          writeFailures.push(error);
          throw error;
        }
      },
      seedKeyHash: null
    });

    return ok({ outcome: answer.ok ? answer.outcome : null });
  } catch (error) {
    if (writeFailures.includes(error)) {
      return nook({ cause: error, code: bootRefusals.keyNotWritten });
    }

    throw error;
  }
};
