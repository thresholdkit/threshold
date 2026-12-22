// Advisory-lock contention and the password callback in a real authentication need a live server.
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { describe, expect, it } from "vite-plus/test";

import { createPool } from "../connections/pools";
import { createTenantStorage } from "./createTenantStorage";
import { passthroughBinding } from "./storageHooks.testUtils";

const limits = { connectionTimeoutMillis: 5000, idleTimeoutMillis: 1000, max: 5, maxLifetimeSeconds: 60 } as const;

const createDeferred = () => {
  const { promise, resolve } = Promise.withResolvers<void>();

  return { promise, resolve };
};

describe("createTenantStorage against Postgres", () => {
  it("a second transaction cannot take a held catalog lock", async () => {
    await withTestDatabase(async ({ connection: { database, host, password, port, user } }) => {
      const passwordCalls: number[] = [];
      const pool = createPool({
        connection: { database, host, port, ssl: false, user },
        limits,
        password: async () => {
          passwordCalls.push(passwordCalls.length);

          return password;
        }
      });

      pool.on("error", () => undefined);

      try {
        const storage = createTenantStorage({ binding: passthroughBinding, pool, schema: "public" });
        const acquiredByFirst = createDeferred();
        const releaseFirst = createDeferred();

        const first = storage.tenantScoped({
          tenant: null,
          work: async (tx) => {
            const acquired = await tx.tryCatalogLock();

            acquiredByFirst.resolve();
            await releaseFirst.promise;

            return acquired;
          }
        });

        await acquiredByFirst.promise;

        const second = await storage.tenantScoped({ tenant: null, work: (tx) => tx.tryCatalogLock() });

        releaseFirst.resolve();

        const firstAcquired = await first;
        const third = await storage.tenantScoped({ tenant: null, work: (tx) => tx.tryCatalogLock() });

        expect({ first: firstAcquired, second, third }).toStrictEqual({ first: true, second: false, third: true });
        expect(passwordCalls.length).toBeGreaterThanOrEqual(1);
      } finally {
        await pool.end();
      }
    });
  });
});
