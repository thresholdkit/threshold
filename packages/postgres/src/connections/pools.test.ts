import type { Pool } from "pg";

import { describe, expect, it } from "vite-plus/test";

import { createPool, type PoolConnection, type PoolLimits } from "./pools";

const limits = {
  connectionTimeoutMillis: 1000,
  idleTimeoutMillis: 2000,
  max: 10,
  maxLifetimeSeconds: 900
} as const satisfies PoolLimits;

const connectionTo = ({ port }: { port: number }) => ({
  database: "fixture",
  host: "127.0.0.1",
  port,
  ssl: false as const,
  user: "fixture"
});

const withPool = async ({ pool, run }: { pool: Pool; run: () => Promise<void> }) => {
  try {
    await run();
  } finally {
    await pool.end();
  }
};

describe("createPool", () => {
  it("drops fields outside the named connection and limit fields", async () => {
    const connection = { ...connectionTo({ port: 1 }), connectionString: "postgres://other@elsewhere/db" };
    const extraLimits = { ...limits, application_name: "stray" };
    const pool = createPool({
      connection: connection as PoolConnection,
      limits: extraLimits as PoolLimits,
      password: async () => "secret"
    });

    await withPool({
      pool,
      run: async () => {
        expect(Object.hasOwn(pool.options, "connectionString")).toBe(false);
        expect(Object.hasOwn(pool.options, "application_name")).toBe(false);
      }
    });
  });

  it("applies the limits", async () => {
    const pool = createPool({ connection: connectionTo({ port: 1 }), limits, password: async () => "secret" });

    await withPool({ pool, run: async () => expect(pool.options).toMatchObject(limits) });
  });
});
