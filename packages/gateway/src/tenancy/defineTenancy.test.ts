import { bindLocks, lockClasses } from "@thresholdkit/postgres";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { separationOf } from "../testing/separation.testUtils";
import { createTestDb } from "../testing/testDb.testUtils";
import { defineTenancy } from "./defineTenancy";

const workspaceSchema = z.strictObject({ workspaceId: z.uuid() }).readonly().brand<"Workspace">();

const CATALOG_KEY_ID = 0;

const forced = defineTenancy as (definition: object) => unknown;

const { db } = createTestDb();

const workspaceSeparation = separationOf({ fields: { workspaceId: true } });

describe("defineTenancy with a null tenant", () => {
  const tenancy = defineTenancy({ schema: z.null() });

  it("binds without touching the transaction", async () => {
    const same = await db.transaction().execute(async (tx) => {
      const bound = await tenancy.binding.bind({ lock: bindLocks.shared, tenant: null, tx });

      return bound === tx;
    });

    expect(same).toBe(true);
  });

  it("uses the catalog lock key and has no scoping", () => {
    expect(tenancy.binding.catalogLock(null)).toStrictEqual([lockClasses.catalog, CATALOG_KEY_ID]);
    expect(tenancy.scoping).toBeNull();
  });
});

describe("defineTenancy with a tenant", () => {
  it("returns the schema with the binding and scoping of its separation", () => {
    expect(defineTenancy({ schema: workspaceSchema, separatedBy: workspaceSeparation })).toStrictEqual({
      binding: workspaceSeparation.binding,
      schema: workspaceSchema,
      scoping: workspaceSeparation.scoping
    });
  });

  it.each([
    { definition: { schema: workspaceSchema }, what: "a tenant schema without a separation" },
    { definition: { schema: workspaceSchema, separatedBy: null }, what: "a tenant schema with a null separation" },
    { definition: { schema: workspaceSchema.nullable() }, what: "a nullable tenant schema without a separation" },
    { definition: { schema: z.null(), separatedBy: workspaceSeparation }, what: "the null schema with a separation" }
  ])("throws for $what", ({ definition }) => {
    expect(() => forced(definition)).toThrow(TypeError);
  });
});
