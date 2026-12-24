// Only a server shows what a tenant's transaction is: its isolation and access mode, the reach of its statement
// timeout, its constraint checks, what a rollback removes and who waits for its catalog lock. A real authentication
// calls the password callback.
import { ENGINE_SCHEMA, engineTrack, tenantAccessModes, tenantIsolationLevels } from "@thresholdkit/engine";
import { type TestDatabase, withTestDatabase } from "@thresholdkit/postgres-testkit";
import { createItWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { describe, expect, it } from "vite-plus/test";

import { createPool } from "../connections/pools";
import { createLockKey, lockClasses } from "../locks/lockRegistry";
import { prepareStorage } from "../tracks/prepareStorage";
import { createTenantStorage } from "./createTenantStorage";
import { type TenantBinding, reconcileModes } from "./storageHooks";
import { passthroughBinding } from "./storageHooks.testUtils";

const PUBLIC_SCHEMA = "public";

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
        const storage = createTenantStorage({ binding: passthroughBinding, pool, schema: PUBLIC_SCHEMA });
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

const TIMEOUT_MS = 5000;
const FOREIGN_KEY_VIOLATION = "23503";
const MISSING_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";

// One connection, so that what one transaction leaves behind on it is seen by the next.
const createSingleConnectionPool = ({ connection: { database, host, password, port, user } }: TestDatabase) => {
  const pool = createPool({
    connection: { database, host, port, ssl: false, user },
    limits: { ...limits, max: 1 },
    password: async () => password
  });

  pool.on("error", () => undefined);

  return pool;
};

const itWithEngineTrack = createItWithDatabase(({ db }) =>
  prepareStorage({ components: [engineTrack], db, mode: reconcileModes.apply, scoping: null })
);

describe("a tenant's transaction against Postgres", () => {
  itWithEngineTrack("runs in the isolation, access mode and statement timeout asked for", async ({ database }) => {
    const pool = createSingleConnectionPool(database);
    const settingsAtBind: unknown[] = [];
    const readSettings = (tx: Parameters<Parameters<typeof storage.tenantScoped>[0]["work"]>[0]) =>
      tx
        .selectNoFrom((eb) => [
          eb.fn<string>("current_setting", [eb.val("transaction_isolation")]).as("isolation"),
          eb.fn<string>("current_setting", [eb.val("transaction_read_only")]).as("readOnly"),
          eb.fn<string>("current_setting", [eb.val("statement_timeout")]).as("timeout")
        ])
        .executeTakeFirstOrThrow();
    const binding = {
      ...passthroughBinding,
      bind: async ({ tx }) => {
        const { timeout } = await tx
          .selectNoFrom((eb) => eb.fn<string>("current_setting", [eb.val("statement_timeout")]).as("timeout"))
          .$castTo<{ timeout: string }>()
          .executeTakeFirstOrThrow();
        settingsAtBind.push(timeout);

        return tx;
      }
    } as const satisfies TenantBinding<null>;
    const storage = createTenantStorage({ binding, pool, schema: ENGINE_SCHEMA });

    try {
      const asked = await storage.tenantScoped({
        accessMode: tenantAccessModes.readOnly,
        isolation: tenantIsolationLevels.repeatableRead,
        tenant: null,
        timeoutMs: TIMEOUT_MS,
        work: readSettings
      });
      const byDefault = await storage.tenantScoped({ tenant: null, work: readSettings });

      expect(asked).toStrictEqual({ isolation: "repeatable read", readOnly: "on", timeout: "5s" });
      expect(byDefault).toStrictEqual({ isolation: "read committed", readOnly: "off", timeout: "0" });
      // The timeout is there before the binding runs.
      expect(settingsAtBind).toStrictEqual(["5s", "0"]);
    } finally {
      await pool.end();
    }
  });

  itWithEngineTrack("checks deferred constraints when it is told to", async ({ database }) => {
    const pool = createSingleConnectionPool(database);
    const storage = createTenantStorage({ binding: passthroughBinding, pool, schema: ENGINE_SCHEMA });
    const steps: string[] = [];

    try {
      const written = storage.tenantScoped({
        tenant: null,
        work: async (tx) => {
          const { id } = await tx
            .insertInto("entities")
            .values({ external_id: "atlas", type: "individual" })
            .returning("id")
            .executeTakeFirstOrThrow();

          await tx.setConstraints("immediate");
          await tx.setConstraints("deferred");
          // Names a dimension value that does not exist, which a deferred foreign key lets in until it is checked.
          await tx
            .insertInto("entity_dimension_values")
            .values({ dimension_id: MISSING_ID, dimension_value_id: MISSING_ID, entity_id: id })
            .execute();
          steps.push("inserted");
          await tx.setConstraints("immediate");
          steps.push("checked");
        }
      });

      await expect(written).rejects.toMatchObject({ code: FOREIGN_KEY_VIOLATION });
      expect(steps).toStrictEqual(["inserted"]);
    } finally {
      await pool.end();
    }
  });

  itWithEngineTrack("rolls back what failing work wrote, and rethrows its error", async ({ database }) => {
    const pool = createSingleConnectionPool(database);
    const storage = createTenantStorage({ binding: passthroughBinding, pool, schema: ENGINE_SCHEMA });
    const failure = new Error("The work failed.");

    try {
      const written = storage.tenantScoped({
        tenant: null,
        work: async (tx) => {
          await tx.insertInto("entities").values({ external_id: "atlas", type: "individual" }).execute();
          throw failure;
        }
      });

      await expect(written).rejects.toBe(failure);
      expect(
        await storage.tenantScoped({ tenant: null, work: (tx) => tx.selectFrom("entities").select("id").execute() })
      ).toStrictEqual([]);
    } finally {
      await pool.end();
    }
  });

  itWithEngineTrack("locks the catalog by the binding's key for the tenant", async ({ database }) => {
    const pool = createPool({
      connection: { ...database.connection, ssl: false },
      limits,
      password: async () => database.connection.password
    });
    pool.on("error", () => undefined);
    const binding = {
      bind: async ({ tx }) => tx,
      catalogLock: (tenant) => {
        const key = createLockKey({ id: tenant, lockClass: lockClasses.catalog });

        if (!key.ok) {
          throw new TypeError(key.code);
        }

        return key.key;
      }
    } as const satisfies TenantBinding<number>;
    const storage = createTenantStorage({ binding, pool, schema: ENGINE_SCHEMA });
    const tryLock = (tenant: number) => storage.tenantScoped({ tenant, work: (tx) => tx.tryCatalogLock() });

    try {
      const answers = await storage.tenantScoped({
        tenant: 1,
        work: async (tx) => ({ held: await tx.tryCatalogLock(), other: await tryLock(2), same: await tryLock(1) })
      });

      expect(answers).toStrictEqual({ held: true, other: true, same: false });
    } finally {
      await pool.end();
    }
  });
});
