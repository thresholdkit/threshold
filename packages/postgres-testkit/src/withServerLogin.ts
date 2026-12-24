import { randomUUID } from "node:crypto";

import { type TestDatabase, withDatabaseHandle } from "./databaseHandle";
import {
  createServerRole,
  dropOwned,
  dropRole,
  grantLaterRows,
  grantLaterSequenceUse,
  grantRows,
  grantSchemaUse,
  grantSequenceUse,
  joinRole
} from "./expressions/serverRole";

const ROLE_PREFIX = "server_";

const grants = [grantSchemaUse, grantRows, grantSequenceUse, grantLaterRows, grantLaterSequenceUse];

// Runs `work` with a login that does not own the tables, so row level security applies to it as it does to a server.
// Roles belong to the whole PostgreSQL server, so each call creates its own and drops it afterwards.
export const withServerLogin = async <Result>({
  database: { connection, db },
  schemas,
  work
}: {
  database: TestDatabase;
  schemas: readonly string[];
  work: (server: TestDatabase) => Promise<Result>;
}): Promise<Result> => {
  const role = `${ROLE_PREFIX}${randomUUID().replaceAll("-", "")}`;
  const password = randomUUID();

  await createServerRole({ password, role }).execute(db);

  const removeRole = async () => {
    await joinRole({ role }).execute(db);
    await dropOwned({ role }).execute(db);
    await dropRole({ role }).execute(db);
  };

  try {
    for (const schema of schemas) {
      for (const grant of grants) {
        await grant({ role, schema }).execute(db);
      }
    }
  } catch (error) {
    await removeRole();
    throw error;
  }

  return withDatabaseHandle({ cleanup: removeRole, connection: { ...connection, password, user: role }, work });
};
