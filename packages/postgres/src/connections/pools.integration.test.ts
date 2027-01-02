// Only a server shows how a pool lives through what happens to its database: a session the server ends and a rotated
// password.
import type { TestDatabase } from "@thresholdkit/postgres-testkit";

import { createItWithServerLogin, itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { sql } from "kysely";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { describe, expect, vi } from "vite-plus/test";

import { createPool, type PoolLimits, type PoolPassword } from "./pools";

const limits = {
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 10_000,
  max: 5,
  maxLifetimeSeconds: 900
} as const satisfies PoolLimits;
const SHORT_LIFETIME_SECONDS = 0.2;
// Longer than a test may run, so that only the lifetime can retire a connection.
const NEVER_IDLE_MS = 600_000;
const TERMINATE_TIMEOUT_MS = 5000;
const ADMIN_SHUTDOWN = "57P01";

// A login of its own, whose password a test can change.
const itWithLogin = createItWithServerLogin({ prepare: async () => undefined, schemas: [] });

const openPool = ({
  connection: { database, host, password, port, user },
  idleTimeoutMillis = limits.idleTimeoutMillis,
  maxLifetimeSeconds = limits.maxLifetimeSeconds,
  passwordSource = async () => password
}: {
  connection: TestDatabase["connection"];
  idleTimeoutMillis?: number;
  maxLifetimeSeconds?: number;
  passwordSource?: PoolPassword;
}) =>
  createPool({
    connection: { database, host, port, ssl: false, user },
    limits: { ...limits, idleTimeoutMillis, maxLifetimeSeconds },
    password: passwordSource
  });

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
        const client = await pool.connect();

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

  itWithLogin("uses the new password after it was rotated", async ({ database, server }) => {
    let current = server.connection.password;
    const passwordSource = vi.fn(async () => current);
    const pool = openPool({
      connection: server.connection,
      idleTimeoutMillis: NEVER_IDLE_MS,
      maxLifetimeSeconds: SHORT_LIFETIME_SECONDS,
      passwordSource
    });

    pool.on("error", () => undefined);

    try {
      const retired = once(pool, "remove");

      await expect(pool.query("select 1 as value")).resolves.toMatchObject({ rows: [{ value: 1 }] });

      current = randomUUID();
      // Kysely has no statement for roles.
      await sql`alter role ${sql.id(server.connection.user)} password ${sql.lit(current)}`.execute(database.db);
      await retired;

      await expect(pool.query("select 1 as value")).resolves.toMatchObject({ rows: [{ value: 1 }] });
      expect(passwordSource).toHaveBeenCalledTimes(2);
    } finally {
      await pool.end();
    }
  });

  itWithDatabase(
    "reports an idle connection that the server ended, and answers the next query",
    async ({ database }) => {
      const pool = openPool({ connection: database.connection });
      const reported = once(pool, "error");
      // once() stops listening after the first error, and the teardown can end a connection that is still closing.
      pool.on("error", () => undefined);

      try {
        const { rows } = await pool.query<{ pid: number }>("select pg_backend_pid() as pid");

        await database.db
          .selectNoFrom((eb) =>
            eb
              .fn<boolean>("pg_terminate_backend", [eb.val(rows[0]?.pid), eb.val(TERMINATE_TIMEOUT_MS)])
              .as("terminated")
          )
          .execute();

        await expect(reported).resolves.toMatchObject([{ code: ADMIN_SHUTDOWN }, expect.anything()]);
        await expect(pool.query("select 1 as value")).resolves.toMatchObject({ rows: [{ value: 1 }] });
      } finally {
        await pool.end();
      }
    }
  );
});
