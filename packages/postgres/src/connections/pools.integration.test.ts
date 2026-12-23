// Mocks cannot prove this: only a backend session that the server really ends shows whether pg's client error
// listeners let the process survive a connection lost while a client is checked out.
import type { PoolClient } from "pg";

import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { sql } from "kysely";
import { describe, expect } from "vite-plus/test";

import { createPool, type PoolLimits } from "./pools";

const limits = {
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 10_000,
  max: 5,
  maxLifetimeSeconds: 900
} as const satisfies PoolLimits;

describe("createPool against Postgres", () => {
  itWithDatabase(
    "rejects the work on a client whose session the server ended, and keeps the process and the pool running",
    async ({ database }) => {
      const { connection } = database;
      const pool = createPool({
        connection: {
          database: connection.database,
          host: connection.host,
          port: connection.port,
          ssl: false,
          user: connection.user
        },
        limits,
        password: async () => connection.password
      });
      const unhandled: unknown[] = [];
      // Resolves when pg reports the lost client as ended, or when the process reports an uncaught error. Without a
      // fix the second happens, because the client's error event has no listener and throws.
      const { promise: noticed, resolve: markNoticed } = Promise.withResolvers<void>();
      const recordUnhandled = (error: unknown) => {
        unhandled.push(error);
        markNoticed();
      };

      pool.on("error", () => undefined);
      process.on("uncaughtException", recordUnhandled);

      try {
        const client: PoolClient = await pool.connect();

        try {
          const { rows } = await client.query<{ pid: number }>("select pg_backend_pid() as pid");
          const [backend] = rows;

          if (backend === undefined) {
            throw new Error("pg_backend_pid() returned no row");
          }

          await client.query("begin");
          client.once("end", () => markNoticed());

          await sql<boolean>`select pg_terminate_backend(${backend.pid})`.execute(database.db);
          await noticed;

          await expect(client.query("select 1")).rejects.toThrow(/not queryable/);
          expect(unhandled).toStrictEqual([]);

          await expect(pool.query("select 1 as value")).resolves.toMatchObject({ rows: [{ value: 1 }] });
        } finally {
          client.release();
        }

        expect(pool.totalCount).toBe(1);
      } finally {
        process.off("uncaughtException", recordUnhandled);
        await pool.end();
      }
    }
  );
});
