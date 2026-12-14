import type { UnionOf } from "@thresholdkit/shared-utilities/types";
import type { Transaction } from "kysely";

import type { LockKey } from "./lockRegistry";

export const advisoryLockModes = {
  exclusive: "exclusive",
  shared: "shared"
} as const;

export type AdvisoryLockMode = UnionOf<typeof advisoryLockModes>;

const lockFunctions: Record<AdvisoryLockMode, string> = {
  exclusive: "pg_try_advisory_xact_lock",
  shared: "pg_try_advisory_xact_lock_shared"
};

// Never waits, so the loser learns at once. Transaction-scoped, so a dropped connection cannot leave it held.
export const tryTransactionLock = async <Database>({
  key: [classId, key],
  mode,
  tx
}: {
  key: LockKey;
  mode: AdvisoryLockMode;
  tx: Pick<Transaction<Database>, "selectNoFrom">;
}): Promise<boolean> => {
  const { acquired } = await tx
    .selectNoFrom((eb) => eb.fn<boolean>(lockFunctions[mode], [eb.val(classId), eb.val(key)]).as("acquired"))
    .$castTo<{ acquired: boolean }>()
    .executeTakeFirstOrThrow();

  return acquired;
};
