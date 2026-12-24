// What a binding is given and what the work receives. What the transaction does is proven against PostgreSQL.
import type { KyselyPlugin } from "kysely";

import { type EngineStorage, ENGINE_SCHEMA } from "@thresholdkit/engine";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import type { TenantBinding } from "./storageHooks";

import { catalogLockKey } from "../locks/constantLockKeys";
import { createIdlePool } from "../testing/idlePool.testUtils";
import { createTenantStorage } from "./createTenantStorage";
import { passthroughBinding } from "./storageHooks.testUtils";

const TENANT_REF = { id: "tenant-1" };

describe("createTenantStorage", () => {
  it("binds through the binding with a shared lock before work runs", async () => {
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
    const storage = createTenantStorage({ binding, pool: createIdlePool(), schema: ENGINE_SCHEMA });

    await storage.tenantScoped({
      tenant: TENANT_REF,
      work: async () => {
        events.push("work");
      }
    });

    expect(binds).toStrictEqual([{ lock: "shared", tenant: TENANT_REF }]);
    expect(events).toStrictEqual(["bind", "work"]);
  });

  it("runs work on the transaction that bind returns", async () => {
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
    const storage = createTenantStorage({ binding, pool: createIdlePool(), schema: ENGINE_SCHEMA });

    await storage.tenantScoped({
      tenant: null,
      work: async (tx) => {
        await tx.selectNoFrom((eb) => eb.val(1).as("one")).execute();
      }
    });

    expect(seen).toStrictEqual(["SelectQueryNode"]);
  });

  it("exposes only the port's members", async () => {
    const storage = createTenantStorage({ binding: passthroughBinding, pool: createIdlePool(), schema: ENGINE_SCHEMA });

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

  it("is an engine storage for the binding's tenant reference", () => {
    expectTypeOf(
      createTenantStorage({ binding: passthroughBinding, pool: createIdlePool(), schema: ENGINE_SCHEMA })
    ).toEqualTypeOf<EngineStorage<null>>();
  });
});
