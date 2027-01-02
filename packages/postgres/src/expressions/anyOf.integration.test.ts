// Only a server shows what `any` matches with an empty list, and that one parameter carries more values than a statement can have parameters.
import type { ReadonlyList } from "@thresholdkit/utilities";

import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { type Kysely } from "kysely";
import { describe, expect } from "vite-plus/test";

import { anyOf } from "./anyOf";
import { arrayAgg } from "./arrayAgg";

type Tables = { boards: { owner: string } };

// One more than the count of parameters can hold.
const VALUE_COUNT = 65_536;

const createBoards = async (db: Kysely<unknown>) => {
  await db.schema
    .createTable("boards")
    .addColumn("owner", "text", (column) => column.notNull())
    .execute();
  const boards = db.$extendTables<Tables>();
  await boards
    .insertInto("boards")
    .values([{ owner: "anna" }, { owner: "bruno" }, { owner: "chen" }])
    .execute();

  return boards;
};

const ownersAmong = async ({ db, owners }: { db: Kysely<Tables>; owners: ReadonlyList<string> }) => {
  const { found } = await db
    .selectFrom("boards")
    .select((eb) => arrayAgg(eb.ref("owner")).as("found"))
    .where("owner", "=", anyOf(owners))
    .executeTakeFirstOrThrow();

  return found;
};

describe("anyOf against Postgres", () => {
  itWithDatabase("matches each of the values, and nothing for an empty list", async ({ database: { db } }) => {
    const boards = await createBoards(db);

    const found = await ownersAmong({ db: boards, owners: ["anna", "chen"] });

    expect(found).toHaveLength(2);
    expect(found).toStrictEqual(expect.arrayContaining(["anna", "chen"]));
    expect(await ownersAmong({ db: boards, owners: [] })).toStrictEqual([]);
  });

  itWithDatabase("takes more values than a statement can have parameters", async ({ database: { db } }) => {
    const boards = await createBoards(db);
    const owners = [...Array.from({ length: VALUE_COUNT }, (_, index) => `user ${index}`), "bruno"];

    expect(await ownersAmong({ db: boards, owners })).toStrictEqual(["bruno"]);
  });
});
