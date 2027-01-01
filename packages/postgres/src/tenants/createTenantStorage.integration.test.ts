// Only a server shows what a tenant's transaction is: its isolation and access mode, the reach of its statement
// timeout, its constraint checks, what a commit keeps and a rollback removes, and who waits for its catalog lock.
import { ENGINE_SCHEMA, tenantAccessModes, tenantIsolationLevels } from "@thresholdkit/engine";
import { nook, ok } from "@thresholdkit/utilities";
import { describe, expect, vi } from "vite-plus/test";

import { type createPool } from "../connections/pools";
import { advisoryLockModes, tryTransactionLock } from "../locks/advisoryLocks";
import { createLockKey, lockClasses } from "../locks/lockRegistry";
import { createEnginePool, itWithEngine } from "../testing/engineDatabase.testUtils";
import { createTenantStorage } from "./createTenantStorage";
import { defineTenantBinding } from "./defineTenantBinding";
import { passthroughBinding } from "./storageHooks.testUtils";

const TIMEOUT_MS = 5000;
const FOREIGN_KEY_VIOLATION = "23503";
const MISSING_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const TERMINATE_TIMEOUT_MS = 5000;

const externalIdsIn = (storage: ReturnType<typeof createTenantStorage<null>>) =>
  storage.tenantScoped({
    tenant: null,
    work: async (tx) => ok({ rows: await tx.selectFrom("entities").select("external_id as externalId").execute() })
  });

// One connection, so that what one transaction leaves behind on it is seen by the next.
const itWithSingleConnection = itWithEngine.extend<{ single: ReturnType<typeof createPool> }>({
  single: async ({ database }, use) => {
    const pool = createEnginePool({ database, max: 1 });

    try {
      await use(pool);
    } finally {
      await pool.end();
    }
  }
});

describe("a tenant's transaction against Postgres", () => {
  itWithSingleConnection("runs in the isolation, access mode and statement timeout asked for", async ({ single }) => {
    const settingsAtBind: unknown[] = [];
    const readSettings = async (tx: Parameters<Parameters<typeof storage.tenantScoped>[0]["work"]>[0]) =>
      ok(
        await tx
          .selectNoFrom((eb) => [
            eb.fn<string>("current_setting", [eb.val("transaction_isolation")]).as("isolation"),
            eb.fn<string>("current_setting", [eb.val("transaction_read_only")]).as("readOnly"),
            eb.fn<string>("current_setting", [eb.val("statement_timeout")]).as("timeout")
          ])
          .executeTakeFirstOrThrow()
      );
    const binding = defineTenantBinding({
      ...passthroughBinding,
      bind: async ({ tx }) => {
        const { timeout } = await tx
          .selectNoFrom((eb) => eb.fn<string>("current_setting", [eb.val("statement_timeout")]).as("timeout"))
          .$castTo<{ timeout: string }>()
          .executeTakeFirstOrThrow();
        settingsAtBind.push(timeout);

        return tx;
      }
    });
    const storage = createTenantStorage({ binding, pool: single, schema: ENGINE_SCHEMA });

    const asked = await storage.tenantScoped({
      accessMode: tenantAccessModes.readOnly,
      isolation: tenantIsolationLevels.repeatableRead,
      tenant: null,
      timeoutMs: TIMEOUT_MS,
      work: readSettings
    });
    const byDefault = await storage.tenantScoped({ tenant: null, work: readSettings });

    expect(asked).toStrictEqual({ isolation: "repeatable read", ok: true, readOnly: "on", timeout: "5s" });
    expect(byDefault).toStrictEqual({ isolation: "read committed", ok: true, readOnly: "off", timeout: "0" });
    // The timeout is there before the binding runs.
    expect(settingsAtBind).toStrictEqual(["5s", "0"]);
  });

  itWithSingleConnection("checks deferred constraints when it is told to", async ({ single }) => {
    const storage = createTenantStorage({ binding: passthroughBinding, pool: single, schema: ENGINE_SCHEMA });
    const steps: string[] = [];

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

        return ok();
      }
    });

    await expect(written).rejects.toMatchObject({ code: FOREIGN_KEY_VIOLATION });
    expect(steps).toStrictEqual(["inserted"]);
  });

  itWithSingleConnection("rolls back what failing work wrote, and rethrows its error", async ({ single }) => {
    const storage = createTenantStorage({ binding: passthroughBinding, pool: single, schema: ENGINE_SCHEMA });
    const failure = new Error("The work failed.");

    const written = storage.tenantScoped({
      tenant: null,
      work: async (tx) => {
        await tx.insertInto("entities").values({ external_id: "atlas", type: "individual" }).execute();
        throw failure;
      }
    });

    await expect(written).rejects.toBe(failure);
    expect(await externalIdsIn(storage)).toStrictEqual({ ok: true, rows: [] });
  });

  itWithSingleConnection("ends the transaction of a bind that fails, and rethrows its error", async ({ single }) => {
    const failure = new Error("The tenant cannot be bound.");
    const binding = defineTenantBinding({
      ...passthroughBinding,
      bind: async () => {
        throw failure;
      }
    });
    const work = vi.fn(async () => ok());

    const written = createTenantStorage({ binding, pool: single, schema: ENGINE_SCHEMA }).tenantScoped({
      tenant: null,
      timeoutMs: TIMEOUT_MS,
      work
    });

    await expect(written).rejects.toBe(failure);
    expect(work).not.toHaveBeenCalled();
    // The timeout was set for that transaction alone, so on the same connection it is gone with it.
    const storage = createTenantStorage({ binding: passthroughBinding, pool: single, schema: ENGINE_SCHEMA });
    const next = await storage.tenantScoped({
      tenant: null,
      work: async (tx) =>
        ok(
          await tx
            .selectNoFrom((eb) => eb.fn<string>("current_setting", [eb.val("statement_timeout")]).as("timeout"))
            .executeTakeFirstOrThrow()
        )
    });
    expect(next).toStrictEqual({ ok: true, timeout: "0" });
  });

  itWithSingleConnection("keeps what work wrote when it returns a success", async ({ single }) => {
    const storage = createTenantStorage({ binding: passthroughBinding, pool: single, schema: ENGINE_SCHEMA });

    await storage.tenantScoped({
      tenant: null,
      work: async (tx) => {
        await tx.insertInto("entities").values({ external_id: "atlas", type: "individual" }).execute();

        return ok();
      }
    });

    expect(await externalIdsIn(storage)).toStrictEqual({ ok: true, rows: [{ externalId: "atlas" }] });
  });

  itWithSingleConnection("rolls back what work wrote before it returned a failure", async ({ single }) => {
    const storage = createTenantStorage({ binding: passthroughBinding, pool: single, schema: ENGINE_SCHEMA });
    const failure = nook({ code: "refused" });

    const written = await storage.tenantScoped({
      tenant: null,
      work: async (tx) => {
        await tx.insertInto("entities").values({ external_id: "atlas", type: "individual" }).execute();

        return failure;
      }
    });

    expect(written).toBe(failure);
    expect(await externalIdsIn(storage)).toStrictEqual({ ok: true, rows: [] });
  });

  itWithSingleConnection("rejects when the rollback of a returned failure fails", async ({ database, single }) => {
    const storage = createTenantStorage({ binding: passthroughBinding, pool: single, schema: ENGINE_SCHEMA });

    const written = storage.tenantScoped({
      tenant: null,
      work: async (tx) => {
        const { pid } = await tx
          .selectNoFrom((eb) => eb.fn<number>("pg_backend_pid", []).as("pid"))
          .executeTakeFirstOrThrow();

        // With a timeout it returns only once the backend is gone.
        await database.db
          .selectNoFrom((eb) =>
            eb.fn<boolean>("pg_terminate_backend", [eb.val(pid), eb.val(TERMINATE_TIMEOUT_MS)]).as("terminated")
          )
          .execute();

        return nook({ code: "refused" });
      }
    });

    await expect(written).rejects.toThrow(Error);
  });

  itWithEngine("locks the catalog by the binding's key for the tenant", async ({ database, pool }) => {
    const binding = defineTenantBinding({
      bind: async ({ tx }) => tx,
      catalogLock: (tenant: number) => {
        const key = createLockKey({ id: tenant, lockClass: lockClasses.catalog });

        if (!key.ok) {
          throw new TypeError(key.code);
        }

        return key.key;
      }
    });
    const storage = createTenantStorage({ binding, pool, schema: ENGINE_SCHEMA });
    const tryLock = (tenant: number) =>
      storage.tenantScoped({ tenant, work: async (tx) => ok({ locked: await tx.tryCatalogLock() }) });

    const answers = await storage.tenantScoped({
      tenant: 1,
      work: async (tx) => ok({ held: await tx.tryCatalogLock(), other: await tryLock(2), same: await tryLock(1) })
    });

    expect(answers).toStrictEqual({
      held: true,
      ok: true,
      other: { locked: true, ok: true },
      same: { locked: false, ok: true }
    });
    // The lock ends with its transaction. Another pool asks, because a session may take its own lock again.
    const afterwards = await database.db
      .transaction()
      .execute((tx) => tryTransactionLock({ key: binding.catalogLock(1), mode: advisoryLockModes.exclusive, tx }));

    expect(afterwards).toBe(true);
  });
});
