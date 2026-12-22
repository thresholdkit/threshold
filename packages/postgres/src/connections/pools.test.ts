import type { Pool } from "pg";

import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { startFakeAuthServer, type FakeAuthServer } from "./fakeAuthServer.testUtils";
import { createPool, type PoolConnection, type PoolLimits } from "./pools";

const limits = {
  connectionTimeoutMillis: 1000,
  idleTimeoutMillis: 2000,
  max: 10,
  maxLifetimeSeconds: 900
} as const satisfies PoolLimits;
const INVALID_PASSWORD_CODE = "28P01";

const servers: FakeAuthServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

const startServer = async ({ acceptLogins = false }: { acceptLogins?: boolean } = {}) => {
  const server = await startFakeAuthServer({ acceptLogins });
  servers.push(server);

  return server;
};

const connectionTo = ({ port }: { port: number }) => ({
  database: "fixture",
  host: "127.0.0.1",
  port,
  ssl: false as const,
  user: "fixture"
});

const FAST_LIFETIME_SECONDS = 0.2;
const LIFETIME_WAIT_MS = 400;

const wait = ({ ms }: { ms: number }) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const useOnce = async ({ pool }: { pool: Pool }) => {
  const client = await pool.connect();
  client.release();
};

const withPool = async ({ pool, run }: { pool: Pool; run: () => Promise<void> }) => {
  try {
    await run();
  } finally {
    await pool.end();
  }
};

describe("createPool", () => {
  it("invokes the password callback for each new connection", async () => {
    const { passwords, port } = await startServer();
    const password = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce("rotated-1")
      .mockResolvedValueOnce("rotated-2");
    const pool = createPool({ connection: connectionTo({ port }), limits, password });

    await withPool({
      pool,
      run: async () => {
        await expect(pool.connect()).rejects.toMatchObject({ code: INVALID_PASSWORD_CODE });
        await expect(pool.connect()).rejects.toMatchObject({ code: INVALID_PASSWORD_CODE });
      }
    });

    expect(password).toHaveBeenCalledTimes(2);
    expect(passwords).toStrictEqual(["rotated-1", "rotated-2"]);
  });

  it("calls the password callback again for a new client after maxLifetimeSeconds", async () => {
    const { passwords, port } = await startServer({ acceptLogins: true });
    const password = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce("rotated-1")
      .mockResolvedValueOnce("rotated-2");
    const pool = createPool({
      connection: connectionTo({ port }),
      limits: { ...limits, maxLifetimeSeconds: FAST_LIFETIME_SECONDS },
      password
    });

    await withPool({
      pool,
      run: async () => {
        await useOnce({ pool });
        await useOnce({ pool });
        expect(password).toHaveBeenCalledTimes(1);

        await wait({ ms: LIFETIME_WAIT_MS });
        await useOnce({ pool });
      }
    });

    expect(passwords).toStrictEqual(["rotated-1", "rotated-2"]);
  });

  it("passes the callback itself and never a connectionString", async () => {
    const password = async () => "secret";
    const pool = createPool({ connection: connectionTo({ port: 1 }), limits, password });

    await withPool({
      pool,
      run: async () => {
        expect(pool.options.password).toBe(password);
        expect(Object.hasOwn(pool.options, "connectionString")).toBe(false);
      }
    });
  });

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
