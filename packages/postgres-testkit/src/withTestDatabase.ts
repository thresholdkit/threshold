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
  const checkedOut = new Set<PoolClient>();

  pool.on("connect", (client) => connected.add(client));
  pool.on("remove", (client) => connected.delete(client));
  pool.on("acquire", (client) => checkedOut.add(client));
  pool.on("release", (_error, client) => checkedOut.delete(client));

  // Without this, pool.end() waits forever for the clients that the work never gave back.
  const closeLeaked = () => {
    const leaked = [...checkedOut];

    leaked.forEach((client) => {
      client.release(true);
      // Kysely still calls release() when a query on this client settles later, and pg-pool throws on a second release.
      client.release = () => undefined;
    });

    return leaked.length;
  };

  const whenDisconnected = () =>
    connected.size === 0
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          pool.on("remove", () => connected.size === 0 && resolve());
        });

  return { closeLeaked, pool, whenDisconnected };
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

    // Returns how many connections the work left checked out. The drop runs even when destroying the handle fails.
    const teardown = async () => {
      try {
        const leaked = tracked.closeLeaked();

        await db.destroy();
        await tracked.whenDisconnected();

        return leaked;
      } finally {
        await dropDatabase({ name }).execute(admin);
      }
    };

    const result = await work({ connection, db }).catch(async (error: unknown) => {
      // A failing teardown must not replace the error that the work threw.
      await teardown().catch(() => undefined);
      throw error;
    });
    const leaked = await teardown();

    // Reached only when the work resolved, so a leak never replaces an error that the work threw.
    if (leaked > 0) {
      throw new Error(`The work left ${leaked} connection(s) checked out: an unfinished transaction or query.`);
    }

    return result;
  } finally {
    await admin.destroy();
  }
};
