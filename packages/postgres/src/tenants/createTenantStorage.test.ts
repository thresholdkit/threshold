import type { KyselyPlugin } from "kysely";

import { type EngineStorage, tenantAccessModes, tenantIsolationLevels } from "@thresholdkit/engine";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import type { TenantBinding } from "./storageHooks";

import { catalogLockKey } from "../locks/constantLockKeys";
import { createRecordingPool } from "../testing/recordingPool.testUtils";
import { createTenantStorage } from "./createTenantStorage";
import { passthroughBinding } from "./storageHooks.testUtils";

const SCHEMA = "engine";
const FIRST_STATEMENT_AFTER_START = 1;
const LAST_STATEMENT_BEFORE_COMMIT = 3;
const TENANT_REF = { id: "tenant-1" };

const sqlOf = ({ queries }: { queries: readonly { sql: string }[] }) => queries.map(({ sql }) => sql);

describe("createTenantStorage", () => {
  it("runs work in one read committed, writable transaction by default", async () => {
    const { pool, queries } = createRecordingPool();
    const storage = createTenantStorage({ binding: passthroughBinding, pool, schema: SCHEMA });

    await storage.tenantScoped({
      tenant: null,
      work: async (tx) => {
        await tx.selectNoFrom((eb) => eb.val(1).as("one")).execute();
      }
    });

    expect(sqlOf({ queries })).toStrictEqual([
      "start transaction isolation level read committed",
      'select $1 as "one"',
      "commit"
    ]);
  });

  it("honours isolation and read only", async () => {
    const { pool, queries } = createRecordingPool();
    const storage = createTenantStorage({ binding: passthroughBinding, pool, schema: SCHEMA });

    await storage.tenantScoped({
      accessMode: tenantAccessModes.readOnly,
      isolation: tenantIsolationLevels.repeatableRead,
      tenant: null,
      work: async () => undefined
    });

    expect(queries[0]?.sql).toBe("start transaction isolation level repeatable read read only");
  });

  it("sets a transaction-local statement timeout before binding", async () => {
    const { pool, queries } = createRecordingPool();
    const storage = createTenantStorage({ binding: passthroughBinding, pool, schema: SCHEMA });

    await storage.tenantScoped({ tenant: null, timeoutMs: 5000, work: async () => undefined });

    expect(queries[1]).toStrictEqual({
      parameters: ["statement_timeout", "5000", true],
      sql: 'select set_config($1, $2, $3) as "timeout"'
    });
  });

  it("binds through the binding with a shared lock before work runs", async () => {
    const { pool, queries } = createRecordingPool();
    const events: string[] = [];
    const binds: unknown[] = [];
    const binding = {
      ...passthroughBinding,
      bind: async ({ lock, tenant, tx }) => {
        events.push("bind");
        binds.push({ lock, tenant });

        return tx;
      },
      catalogLock: () => catalogLockKey
    } as const satisfies TenantBinding<typeof TENANT_REF>;
    const storage = createTenantStorage({ binding, pool, schema: SCHEMA });

    await storage.tenantScoped({
      tenant: TENANT_REF,
      work: async (tx) => {
        events.push("work");
        await tx.selectNoFrom((eb) => eb.val(1).as("one")).execute();
      }
    });

    expect(binds).toStrictEqual([{ lock: "shared", tenant: TENANT_REF }]);
    expect(events).toStrictEqual(["bind", "work"]);
    expect(sqlOf({ queries })).toContain('select $1 as "one"');
  });

  it("sets the statement timeout before bind is called", async () => {
    const { pool, queries } = createRecordingPool();
    const statementsAtBind: string[][] = [];
    const binding = {
      ...passthroughBinding,
      bind: async ({ tx }) => {
        statementsAtBind.push(sqlOf({ queries }));

        return tx;
      }
    } as const satisfies TenantBinding<null>;
    const storage = createTenantStorage({ binding, pool, schema: SCHEMA });

    await storage.tenantScoped({ tenant: null, timeoutMs: 5000, work: async () => undefined });

    expect(statementsAtBind).toStrictEqual([
      ["start transaction isolation level read committed", 'select set_config($1, $2, $3) as "timeout"']
    ]);
  });

  it("runs work on the transaction that bind returns", async () => {
    const { pool } = createRecordingPool();
    const seen: string[] = [];
    const marker: KyselyPlugin = {
      transformQuery: ({ node }) => {
        seen.push(node.kind);

        return node;
      },
      transformResult: async ({ result }) => result
    };
    const binding = {
      ...passthroughBinding,
      bind: async ({ tx }) => tx.withPlugin(marker)
    } as const satisfies TenantBinding<null>;
    const storage = createTenantStorage({ binding, pool, schema: SCHEMA });

    await storage.tenantScoped({
      tenant: null,
      work: async (tx) => {
        await tx.selectNoFrom((eb) => eb.val(1).as("one")).execute();
      }
    });

    expect(seen).toStrictEqual(["SelectQueryNode"]);
  });

  it("tryCatalogLock uses the binding's key exclusively", async () => {
    const { pool, queries } = createRecordingPool({
      respond: (sql) => (sql.includes("pg_try") ? [{ acquired: true }] : [])
    });
    const storage = createTenantStorage({ binding: passthroughBinding, pool, schema: SCHEMA });

    const acquired = await storage.tenantScoped({ tenant: null, work: (tx) => tx.tryCatalogLock() });

    expect(acquired).toBe(true);
    expect(queries[1]).toStrictEqual({
      parameters: [2, 0],
      sql: 'select pg_try_advisory_xact_lock($1, $2) as "acquired"'
    });
  });

  it("setConstraints issues set constraints", async () => {
    const { pool, queries } = createRecordingPool();
    const storage = createTenantStorage({ binding: passthroughBinding, pool, schema: SCHEMA });

    await storage.tenantScoped({
      tenant: null,
      work: async (tx) => {
        await tx.setConstraints("deferred");
        await tx.setConstraints("immediate");
      }
    });

    expect(sqlOf({ queries }).slice(FIRST_STATEMENT_AFTER_START, LAST_STATEMENT_BEFORE_COMMIT)).toStrictEqual([
      "set constraints all deferred",
      "set constraints all immediate"
    ]);
  });

  it("exposes only the port's members", async () => {
    const { pool } = createRecordingPool();
    const storage = createTenantStorage({ binding: passthroughBinding, pool, schema: SCHEMA });

    const keys = await storage.tenantScoped({ tenant: null, work: async (tx) => Object.keys(tx).toSorted() });

    expect(keys).toStrictEqual([
      "deleteFrom",
      "fn",
      "insertInto",
      "selectFrom",
      "selectNoFrom",
      "setConstraints",
      "tryCatalogLock",
      "updateTable"
    ]);
  });

  it("rolls back and rethrows the same error", async () => {
    const { pool, queries } = createRecordingPool();
    const storage = createTenantStorage({ binding: passthroughBinding, pool, schema: SCHEMA });
    const boom = new Error("boom");

    await expect(
      storage.tenantScoped({
        tenant: null,
        work: async () => {
          throw boom;
        }
      })
    ).rejects.toBe(boom);
    expect(sqlOf({ queries }).at(-1)).toBe("rollback");
  });

  it("is an engine storage for the binding's tenant reference", () => {
    const { pool } = createRecordingPool();

    expectTypeOf(createTenantStorage({ binding: passthroughBinding, pool, schema: SCHEMA })).toEqualTypeOf<
      EngineStorage<null>
    >();
  });
});
