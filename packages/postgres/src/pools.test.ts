import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { startFakeAuthServer, type FakeAuthServer } from "./fakeAuthServer.testUtils";
import { createPool, type PoolLimits } from "./pools";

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

const startServer = async () => {
  const server = await startFakeAuthServer();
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

describe("createPool", () => {
  it("invokes the password callback for each new connection (C-1)", async () => {
    const { passwords, port } = await startServer();
    const password = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce("rotated-1")
      .mockResolvedValueOnce("rotated-2");
    const pool = createPool({ connection: connectionTo({ port }), limits, password });

    await expect(pool.connect()).rejects.toMatchObject({ code: INVALID_PASSWORD_CODE });
    await expect(pool.connect()).rejects.toMatchObject({ code: INVALID_PASSWORD_CODE });
    await pool.end();

    expect(password).toHaveBeenCalledTimes(2);
    expect(passwords).toStrictEqual(["rotated-1", "rotated-2"]);
  });

  it("passes the callback itself and never a connectionString", async () => {
    const password = async () => "secret";
    const pool = createPool({ connection: connectionTo({ port: 1 }), limits, password });

    expect(pool.options.password).toBe(password);
    expect(Object.hasOwn(pool.options, "connectionString")).toBe(false);
    await pool.end();
  });

  it("applies the limits", async () => {
    const pool = createPool({ connection: connectionTo({ port: 1 }), limits, password: async () => "secret" });

    expect(pool.options).toMatchObject(limits);
    await pool.end();
  });
});
