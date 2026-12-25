// Only a server shows what a failed login leaves behind: a session that holds one of the server's connections.
import type { TestDatabase } from "@thresholdkit/postgres-testkit";

import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { describe, expect } from "vite-plus/test";

import { createPool, type PoolPassword } from "./pools";

const limits = { connectionTimeoutMillis: 5000, idleTimeoutMillis: 1000, max: 5, maxLifetimeSeconds: 900 } as const;

const openPool = ({
  connection: { database, host, port, user },
  password
}: {
  connection: TestDatabase["connection"];
  password: PoolPassword;
}) => {
  const pool = createPool({ connection: { database, host, port, ssl: false, user }, limits, password });

  pool.on("error", () => undefined);

  return pool;
};

const failure = new Error("The secret store is down.");

describe("a pool whose password source fails, against Postgres", () => {
  itWithDatabase.for([
    { expected: failure.message, failing: async () => Promise.reject(failure), way: "rejects" },
    {
      expected: failure.message,
      failing: (): Promise<string> => {
        throw failure;
      },
      way: "throws"
    },
    {
      expected: "Password must be a string",
      failing: (async () => 0) as unknown as PoolPassword,
      way: "returns no string"
    }
  ])(
    "leaves the server its connections when the source $way, and works once it recovers",
    async ({ expected, failing }, { database }) => {
      const { maxConnections } = await database.db
        .selectNoFrom((eb) => eb.fn<string>("current_setting", [eb.val("max_connections")]).as("maxConnections"))
        .executeTakeFirstOrThrow();
      const recovered = async () => database.connection.password;
      let source: PoolPassword = failing;
      const pool = openPool({ connection: database.connection, password: () => source() });
      const other = openPool({ connection: database.connection, password: recovered });

      try {
        // As many failures as the server has connections in all, so more than it has free.
        for (let attempt = 0; attempt < Number(maxConnections); attempt += 1) {
          await expect(pool.query("select 1")).rejects.toThrow(expected);
        }

        await expect(other.query("select 1 as value")).resolves.toMatchObject({ rows: [{ value: 1 }] });

        source = recovered;

        await expect(pool.query("select 1 as value")).resolves.toMatchObject({ rows: [{ value: 1 }] });
      } finally {
        await other.end();
        await pool.end();
      }
    }
  );
});
