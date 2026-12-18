import { Kysely, PostgresDialect } from "kysely";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";

import { createDatabase } from "./expressions/createDatabase";
import { dropDatabase } from "./expressions/dropDatabase";
import { ADMIN_DATABASE, readTestConnection, type TestConnection } from "./testConnection";

const DATABASE_PREFIX = "t_";
const POOL_SIZE = 10;

export type TestDatabase = { connection: TestConnection & { database: string }; db: Kysely<unknown> };

// Pg-pool resolves end() once it has dropped its clients from its own list, before their sockets close. Dropping the
// database right after would terminate those connections mid-close and surface FATAL 57P01 as an unhandled error.
const createTrackedPool = ({ connection }: { connection: TestDatabase["connection"] }) => {
  const pool = new Pool({ ...connection, max: POOL_SIZE });
  const connected = new Set<PoolClient>();

  pool.on("connect", (client) => connected.add(client));
  pool.on("remove", (client) => connected.delete(client));

  const whenDisconnected = () =>
    connected.size === 0
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          pool.on("remove", () => connected.size === 0 && resolve());
        });

  return { pool, whenDisconnected };
};

const createKysely = ({ pool }: { pool: Pool }) => new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });

// Runs `work` against a fresh, empty database and drops it afterwards, whether `work` resolves or throws.
export const withTestDatabase = async <Result>(work: (database: TestDatabase) => Promise<Result>): Promise<Result> => {
  const base = readTestConnection();
  const name = `${DATABASE_PREFIX}${randomUUID().replaceAll("-", "")}`;
  const admin = createKysely({ pool: new Pool({ ...base, database: ADMIN_DATABASE }) });

  try {
    await createDatabase({ name }).execute(admin);

    const connection = { ...base, database: name };
    const tracked = createTrackedPool({ connection });
    const db = createKysely({ pool: tracked.pool });

    try {
      return await work({ connection, db });
    } finally {
      try {
        await db.destroy();
        await tracked.whenDisconnected();
      } finally {
        await dropDatabase({ name }).execute(admin);
      }
    }
  } finally {
    await admin.destroy();
  }
};
