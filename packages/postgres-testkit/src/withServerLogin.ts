import type { ReadonlyList } from "@thresholdkit/utilities";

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
  joinRole,
  readRoleUse,
  revokeLaterRows,
  revokeLaterSequenceUse,
  revokeRows,
  revokeSchemaUse,
  revokeSequenceUse
} from "./expressions/serverRole";

const ROLE_PREFIX = "server_";

const grants = [grantSchemaUse, grantRows, grantSequenceUse, grantLaterRows, grantLaterSequenceUse];
const revokes = [revokeLaterRows, revokeLaterSequenceUse, revokeRows, revokeSequenceUse, revokeSchemaUse];

// Runs `work` with a login that does not own the tables, so row level security applies to it as it does to a server.
// Roles belong to the whole PostgreSQL server, so each call creates its own and drops it afterwards.
export const withServerLogin = async <Result>({
  database: { connection, db },
  schemas,
  work
}: {
  database: TestDatabase;
  schemas: ReadonlyList<string>;
  work: (server: TestDatabase) => Promise<Result>;
}): Promise<Result> => {
  const role = `${ROLE_PREFIX}${randomUUID().replaceAll("-", "")}`;
  const password = randomUUID();

  // In one transaction, so a grant that fails leaves no role behind.
  await db.transaction().execute(async (tx) => {
    await createServerRole({ password, role }).execute(tx);

    for (const schema of schemas) {
      for (const grant of grants) {
        await grant({ role, schema }).execute(tx);
      }
    }
  });

  const removeRole = async () => {
    await joinRole({ role }).execute(db);

    const { rows } = await readRoleUse({ role }).execute(db);

    // With the role's privileges, the user drops whatever the role owns or was granted. Without them it may still take
    // back what it granted itself, which is all that the helper did.
    if (rows[0]?.inherited) {
      await dropOwned({ role }).execute(db);
    } else {
      for (const schema of schemas) {
        for (const revoke of revokes) {
          await revoke({ role, schema }).execute(db);
        }
      }
    }

    await dropRole({ role }).execute(db);
  };

  return withDatabaseHandle({ cleanup: removeRole, connection: { ...connection, password, user: role }, work });
};
