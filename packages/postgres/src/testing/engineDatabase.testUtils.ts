import type { TestDatabase } from "@thresholdkit/postgres-testkit";

import { engineTrack } from "@thresholdkit/engine";
import { createItWithDatabase } from "@thresholdkit/postgres-testkit/vitest";

import { createPool } from "../connections/pools";
import { reconcileModes } from "../tenants/storageHooks";
import { prepareStorage } from "../tracks/prepareStorage";

const limits = { connectionTimeoutMillis: 5000, idleTimeoutMillis: 1000, max: 5, maxLifetimeSeconds: 60 } as const;

// The pool the engine would use on this database. The caller ends it.
export const createEnginePool = ({
  database: {
    connection: { database, host, password, port, user }
  },
  connectionTimeoutMillis = limits.connectionTimeoutMillis,
  max = limits.max
}: {
  database: TestDatabase;
  connectionTimeoutMillis?: number;
  max?: number;
}) => {
  const pool = createPool({
    connection: { database, host, port, ssl: false, user },
    limits: { ...limits, connectionTimeoutMillis, max },
    password: async () => password
  });

  pool.on("error", () => undefined);

  return pool;
};

// A database with the engine's schema, and a pool on it that is ended after the test.
export const itWithEngine = createItWithDatabase(({ db }) =>
  prepareStorage({ components: [engineTrack], db, mode: reconcileModes.apply, scoping: null })
).extend<{ pool: ReturnType<typeof createPool> }>({
  pool: async ({ database }, use) => {
    const pool = createEnginePool({ database });

    try {
      await use(pool);
    } finally {
      await pool.end();
    }
  }
});
