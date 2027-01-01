import { createPool, type PoolConnection, type PoolPassword } from "@thresholdkit/postgres";
import {
  type FailureOutput,
  MS_PER_SECOND,
  nook,
  type Nullable,
  ok,
  type SuccessOutput,
  toSafeListener
} from "@thresholdkit/utilities";
import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from "kysely";

const CONNECTION_TIMEOUT_SECONDS = 5;
const IDLE_TIMEOUT_SECONDS = 10;
const MAX_LIFETIME_SECONDS = 1800;
// A query that takes this long loses its connection, so a connection that died in silence is not waited for again.
const QUERY_TIMEOUT_SECONDS = 5;

// Built once, without a connection: the query runs on a client that can be dropped while it waits.
const { sql: PING_SQL } = new Kysely<unknown>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (db) => new PostgresIntrospector(db),
    createQueryCompiler: () => new PostgresQueryCompiler()
  }
})
  .selectNoFrom((eb) => eb.lit(1).as("one"))
  .compile();

export type PingResult = SuccessOutput | FailureOutput<{ cause: unknown }>;

// Asks whether the database answers, on one connection of its own: a busy request pool is not a lost database.
export const createPing = ({
  connection,
  onPoolError,
  password
}: {
  connection: PoolConnection;
  onPoolError: (error: Error) => void;
  password: PoolPassword;
}) => {
  const pool = createPool({
    connection,
    limits: {
      connectionTimeoutMillis: CONNECTION_TIMEOUT_SECONDS * MS_PER_SECOND,
      idleTimeoutMillis: IDLE_TIMEOUT_SECONDS * MS_PER_SECOND,
      max: 1,
      maxLifetimeSeconds: MAX_LIFETIME_SECONDS
    },
    password
  });
  pool.on("error", toSafeListener(onPoolError));
  let closing = false;
  // Drops the connection of the query that is waited for.
  let drop: Nullable<() => void> = null;

  return {
    // Ends the connection, also under a query that does not return: nobody needs its answer any more.
    close: async () => {
      closing = true;
      drop?.();
      await pool.end();
    },
    ping: async (): Promise<PingResult> => {
      // A lost or slow database is an expected failure: the driver throws it, here and nowhere else.
      try {
        const client = await pool.connect();
        let released = false;
        const release = ({ destroy }: { destroy: boolean }) => {
          if (!released) {
            released = true;
            client.release(destroy);
          }
        };
        const abandon = () => release({ destroy: true });

        // It may have been closed while this connected.
        if (closing) {
          abandon();

          return nook({ cause: new Error("The instance is closed") });
        }

        const timer = setTimeout(abandon, QUERY_TIMEOUT_SECONDS * MS_PER_SECOND);
        drop = abandon;

        try {
          await client.query(PING_SQL);
          release({ destroy: false });

          return ok();
        } finally {
          clearTimeout(timer);
          abandon();
          drop = null;
        }
      } catch (error) {
        return nook({ cause: error });
      }
    }
  };
};
