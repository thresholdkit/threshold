import { Kysely, PostgresDialect } from "kysely";
import { describe, expect, it } from "vite-plus/test";

import { noTenancy } from "./noTenancy";
import { createRecordingPool } from "./recordingPool.testUtils";
import { bindLocks } from "./tenancyPolicy";

describe("noTenancy", () => {
  it("wrapMigrations is the identity", () => {
    const provider = { getMigrations: async () => ({}) };

    expect(noTenancy.wrapMigrations(provider)).toBe(provider);
  });

  it("bind returns the same transaction and runs nothing", async () => {
    const { pool, queries } = createRecordingPool();
    const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });

    const bound = await db.transaction().execute(async (tx) => {
      const result = await noTenancy.bind({ lock: bindLocks.shared, tenant: null, tx });

      return result === tx;
    });

    expect(bound).toBe(true);
    expect(queries.map(({ sql }) => sql)).toStrictEqual(["begin", "commit"]);
  });

  it("catalogLock is the catalog class with key 0", () => {
    expect(noTenancy.catalogLock(null)).toStrictEqual([2, 0]);
  });

  it("has no track and no reconcile", () => {
    expect(noTenancy.track).toBeUndefined();
    expect(noTenancy.reconcile).toBeUndefined();
  });
});
