import type { TestDatabase } from "@thresholdkit/postgres-testkit";

import { Kysely, PostgresDialect } from "kysely";
import { randomUUID } from "node:crypto";

import { createPool } from "../connections/pools";
import { createRole, dropOwned, dropRole, grantRows, grantUse } from "./expressions/runtimeRole.testUtils";

const limits = { connectionTimeoutMillis: 5000, idleTimeoutMillis: 1000, maxLifetimeSeconds: 60 } as const;

// A login that does not own the tables, so row level security applies to it. It gets one connection, so each statement
// meets what the one before it left behind. Roles belong to the whole server, so each call creates its own.
export const withRuntimeLogin = async ({
  connection: { database, host, port },
  db,
  schema,
  work
}: Pick<TestDatabase, "connection" | "db"> & {
  schema: string;
  work: (runtime: Kysely<unknown>) => Promise<void>;
}) => {
  const role = `runtime_${randomUUID()}`;
  const password = randomUUID();

  await createRole({ name: role, password }).execute(db);

  try {
    await grantUse({ role, schema }).execute(db);
    await grantRows({ role, schema }).execute(db);

    const pool = createPool({
      connection: { database, host, port, ssl: false, user: role },
      limits: { ...limits, max: 1 },
      password: async () => password
    });

    pool.on("error", () => undefined);

    try {
      await work(new Kysely({ dialect: new PostgresDialect({ pool }) }));
    } finally {
      await pool.end();
    }
  } finally {
    await dropOwned({ role }).execute(db);
    await dropRole({ role }).execute(db);
  }
};
