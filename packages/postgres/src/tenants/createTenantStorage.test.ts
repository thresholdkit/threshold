// What a binding is given and what the work receives. What the transaction does is proven against PostgreSQL.
import type { KyselyPlugin } from "kysely";

import { ENGINE_SCHEMA } from "@thresholdkit/engine";
import { ok } from "@thresholdkit/utilities";
import { describe, expect, it } from "vite-plus/test";

import { catalogLockKey } from "../locks/constantLockKeys";
import { createIdlePool } from "../testing/idlePool.testUtils";
import { createTenantStorage } from "./createTenantStorage";
import { defineTenantBinding } from "./defineTenantBinding";
import { passthroughBinding } from "./storageHooks.testUtils";

const TENANT_REF = { id: "tenant-1" };

describe("createTenantStorage", () => {
  it("binds through the binding with a shared lock before work runs", async () => {
    const events: string[] = [];
    const binds: unknown[] = [];
    const binding = defineTenantBinding<typeof TENANT_REF>({
      ...passthroughBinding,
      bind: async ({ lock, tenant, tx }) => {
        events.push("bind");
        binds.push({ lock, tenant });

        return tx;
      },
      catalogLock: () => catalogLockKey
    });
    const storage = createTenantStorage({ binding, pool: createIdlePool(), schema: ENGINE_SCHEMA });

    await storage.tenantScoped({
      tenant: TENANT_REF,
      work: async () => {
        events.push("work");

        return ok();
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
    const binding = defineTenantBinding({
      ...passthroughBinding,
      bind: async ({ tx }) => tx.withPlugin(marker)
    });
    const storage = createTenantStorage({ binding, pool: createIdlePool(), schema: ENGINE_SCHEMA });

    await storage.tenantScoped({
      tenant: null,
      work: async (tx) => {
        await tx.selectNoFrom((eb) => eb.val(1).as("one")).execute();

        return ok();
      }
    });

    expect(seen).toStrictEqual(["SelectQueryNode"]);
  });
});
