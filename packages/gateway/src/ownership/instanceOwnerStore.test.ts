import { describe, expect, it } from "vite-plus/test";

import { createTestDb } from "../testing/testDb.testUtils";
import { instanceOwnerStore } from "./instanceOwnerStore";

const transferWith = async ({ numAffectedRows }: { numAffectedRows: bigint }) => {
  const { db, queries } = createTestDb({ numAffectedRows, rows: [] });
  const result = await db
    .transaction()
    .execute((tx) => instanceOwnerStore.transfer({ from: "user:1", scopeId: "instance", to: "user:2", tx }));

  return { queries, result };
};

describe("instanceOwnerStore", () => {
  it("returns the owner", async () => {
    const { db } = createTestDb({ rows: [{ subject: "user:1" }] });

    expect(await instanceOwnerStore.ownerOf({ db, scopeId: "instance" })).toBe("user:1");
  });

  it("returns null while there is no owner", async () => {
    const { db } = createTestDb();

    expect(await instanceOwnerStore.ownerOf({ db, scopeId: "instance" })).toBeNull();
  });

  it("lists the instance for its owner and nothing for anyone else", async () => {
    const owner = createTestDb({ rows: [{ subject: "user:1" }] });
    const other = createTestDb();

    expect(await instanceOwnerStore.ownedBy({ db: owner.db, subjects: ["user:1"] })).toStrictEqual(["instance"]);
    expect(await instanceOwnerStore.ownedBy({ db: other.db, subjects: ["user:2"] })).toStrictEqual([]);
    expect(other.queries).toStrictEqual([
      {
        parameters: [["user:2"]],
        sql: `select "subject" from "gateway"."instance_owner" where "subject" = any($1)`
      }
    ]);
  });

  it("transfers only from the expected owner", async () => {
    const { queries, result } = await transferWith({ numAffectedRows: 1n });

    expect(result).toStrictEqual({ ok: true });
    expect(queries).toStrictEqual([
      {
        parameters: ["user:2", "user:1"],
        sql: `update "gateway"."instance_owner" set "subject" = $1 where "subject" = $2`
      }
    ]);
  });

  it("takes part in a transaction that another module has narrowed to its own tables", async () => {
    const { db, queries } = createTestDb({ numAffectedRows: 1n, rows: [] });

    await db.transaction().execute(async (tx) => {
      const workspaces = tx.$extendTables<{ workspaces: { name: string } }>().withSchema("workspaces");

      await workspaces.insertInto("workspaces").values({ name: "a" }).execute();
      await instanceOwnerStore.transfer({ from: "user:1", scopeId: "instance", to: "user:2", tx });
    });

    expect(queries.map(({ sql }) => sql)).toStrictEqual([
      `insert into "workspaces"."workspaces" ("name") values ($1)`,
      `update "gateway"."instance_owner" set "subject" = $1 where "subject" = $2`
    ]);
  });

  it("moves nothing within a scope, and asks the database nothing", async () => {
    const { db, queries } = createTestDb();
    const within = { id: "a", kind: "workspace" };

    expect(
      await db
        .transaction()
        .execute((tx) => instanceOwnerStore.transferAll({ previousOwners: ["key:1"], to: "key:2", tx, within }))
    ).toStrictEqual([]);
    expect(queries).toStrictEqual([]);
  });

  it("answers owner_changed when somebody else owns the instance by now", async () => {
    const { result } = await transferWith({ numAffectedRows: 0n });

    expect(result).toStrictEqual({ code: "owner_changed", ok: false });
  });
});
