import type { FailureOutput, SuccessOutput } from "@thresholdkit/utilities";
import type { Kysely, Transaction } from "kysely";

import { commitWhenOk } from "@thresholdkit/postgres";

// READ COMMITTED, whatever the database's default is. A failure rolls back like a throw does, and is returned. Takes no
// locks itself.
export const writeTransaction = <Output extends SuccessOutput | FailureOutput>({
  db,
  run
}: {
  db: Kysely<unknown>;
  run: (tx: Transaction<unknown>) => Promise<Output>;
}): Promise<Output> => commitWhenOk({ builder: db.transaction().setIsolationLevel("read committed"), work: run });
