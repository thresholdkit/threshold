import { type PoolConnection, createPool, type MaintenanceDb } from "@thresholdkit/postgres";
import { nook, ok } from "@thresholdkit/utilities";
import { Kysely, PostgresDialect } from "kysely";

const limits = { connectionTimeoutMillis: 5000, idleTimeoutMillis: 1000, max: 5, maxLifetimeSeconds: 1800 } as const;

// The caller destroys it.
export const createDb = ({ connection, password }: { connection: PoolConnection; password: () => Promise<string> }) => {
  const pool = createPool({ connection, limits, password, prepareStatements: false });
  // An error on an idle connection fails the next query, which reports it.
  pool.on("error", () => undefined);

  return new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });
};

// Whether a query gets through, and why not.
export const probe = async (db: MaintenanceDb) => {
  try {
    await db.selectNoFrom((eb) => eb.lit(1).as("answer")).execute();

    return ok();
  } catch (error) {
    return nook({ cause: error });
  }
};
