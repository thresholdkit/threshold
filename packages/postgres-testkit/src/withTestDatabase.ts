import { randomUUID } from "node:crypto";
import { Pool } from "pg";

import { type TestDatabase, createKysely, withDatabaseHandle } from "./databaseHandle";
import { createDatabase } from "./expressions/createDatabase";
import { dropDatabase } from "./expressions/dropDatabase";
import { ADMIN_DATABASE, readTestConnection } from "./testConnection";

const DATABASE_PREFIX = "t_";

// Runs `work` against a fresh, empty database and drops it afterwards, whether `work` resolves or throws.
export const withTestDatabase = async <Result>(work: (database: TestDatabase) => Promise<Result>): Promise<Result> => {
  const base = readTestConnection();
  const name = `${DATABASE_PREFIX}${randomUUID().replaceAll("-", "")}`;
  const admin = createKysely({ pool: new Pool({ ...base, database: ADMIN_DATABASE }) });

  try {
    await createDatabase({ name }).execute(admin);

    return await withDatabaseHandle({
      cleanup: () => dropDatabase({ name }).execute(admin),
      connection: { ...base, database: name },
      work
    });
  } finally {
    await admin.destroy();
  }
};
