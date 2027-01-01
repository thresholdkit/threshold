import type { Nullable } from "@thresholdkit/utilities";

import { type TestDatabase } from "./databaseHandle";
import { lockTableInShareMode } from "./expressions/lockTable";

type LockCatalog = {
  pg_database: { datname: string; oid: number };
  pg_locks: { database: Nullable<number>; granted: boolean; locktype: string };
};

// A transaction that keeps others from writing the table, until it is rolled back.
export const holdTable = async ({ db, schema, table }: { db: TestDatabase["db"]; schema: string; table: string }) => {
  const holder = await db.startTransaction().execute();

  try {
    await lockTableInShareMode({ schema, table }).execute(holder);
  } catch (error) {
    await holder.rollback().execute();
    throw error;
  }

  return holder;
};

// How many locks of the type are being waited for in the database of `db`.
export const countLockWaiters = async ({
  db,
  lockType
}: {
  db: TestDatabase["db"];
  lockType: string;
}): Promise<number> => {
  const { waiting } = await db
    .withTables<LockCatalog>()
    .selectFrom("pg_locks")
    .innerJoin("pg_database", "pg_database.oid", "pg_locks.database")
    .select((eb) => eb.cast<number>(eb.fn.countAll(), "integer").as("waiting"))
    .where("pg_database.datname", "=", (eb) => eb.fn<string>("current_database"))
    .where("pg_locks.locktype", "=", lockType)
    .where("pg_locks.granted", "=", false)
    .executeTakeFirstOrThrow();

  return waiting;
};
