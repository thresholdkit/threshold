import { type TestDatabase } from "./databaseHandle";
import {
  createDeferredInsertTrigger,
  createRefusingFunction,
  createWaitingFunction,
  dropTrigger
} from "./expressions/commitTrigger";

type Trigger = { db: TestDatabase["db"]; name: string; schema: string; table: string };

// From now on, a commit that inserted into the table waits for the advisory lock of `lockKey`. The function and the
// trigger are made together, or not at all.
export const holdCommits = async ({ db, lockKey, name, schema, table }: Trigger & { lockKey: number }) => {
  await db.transaction().execute(async (trx) => {
    await createWaitingFunction({ lockKey, name }).execute(trx);
    await createDeferredInsertTrigger({ name, schema, table }).execute(trx);
  });
};

// From now on, a commit that inserted into the table fails. The function and the trigger are made together, or not at
// all.
export const refuseCommits = async ({ db, name, schema, table }: Trigger) => {
  await db.transaction().execute(async (trx) => {
    await createRefusingFunction({ name }).execute(trx);
    await createDeferredInsertTrigger({ name, schema, table }).execute(trx);
  });
};

export const dropCommitTrigger = async ({ db, name, schema, table }: Trigger) => {
  await dropTrigger({ name, schema, table }).execute(db);
};
