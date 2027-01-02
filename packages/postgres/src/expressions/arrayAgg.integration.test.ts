// Only a server shows that Postgres types the empty array from the aggregate, and what the driver makes of each array type.
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { type Nullable } from "@thresholdkit/utilities";
import { Kysely, PostgresDialect, sql } from "kysely";
import { describe, expect } from "vite-plus/test";

import { createPool } from "../connections/pools";
import { whenDisconnected } from "../testing/whenDisconnected.testUtils";
import { arrayAgg } from "./arrayAgg";

const AMOUNT = 1.25;
const TOTAL = 7;

const limits = { connectionTimeoutMillis: 5000, idleTimeoutMillis: 10_000, max: 1, maxLifetimeSeconds: 900 };

type Readings = {
  amount: Nullable<number>;
  detail: Nullable<{ level: number }>;
  seen: Nullable<Date>;
  total: Nullable<number>;
};

type Tables = {
  boards: { code: string; id: string; name: Nullable<string>; number: number };
};

const FIRST_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const SECOND_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";

const createBoards = async (db: Kysely<unknown>) => {
  await db.schema
    .createTable("boards")
    .addColumn("id", "uuid", (column) => column.primaryKey())
    .addColumn("name", "text")
    .addColumn("code", "varchar(8)", (column) => column.notNull())
    .addColumn("number", sql`oid`, (column) => column.notNull())
    .execute();

  return db.$extendTables<Tables>();
};

const readColumns = async (db: Kysely<Tables>) =>
  db
    .selectFrom("boards")
    .select((eb) => [
      arrayAgg(eb.ref("id")).as("ids"),
      arrayAgg(eb.ref("name")).as("names"),
      arrayAgg(eb.ref("code")).as("codes"),
      arrayAgg(eb.ref("number")).as("numbers"),
      arrayAgg(eb(eb.val("board:"), "||", eb.cast<string>("id", "text"))).as("labels")
    ])
    .executeTakeFirstOrThrow();

describe("arrayAgg against Postgres", () => {
  itWithDatabase("collects each column and an expression, nulls included", async ({ database: { db } }) => {
    const boards = await createBoards(db);
    await boards
      .insertInto("boards")
      .values([
        { code: "a,b", id: FIRST_ID, name: "Roadmap", number: 1 },
        { code: "NULL", id: SECOND_ID, name: null, number: 2 }
      ])
      .execute();

    const { codes, ids, labels, names, numbers } = await readColumns(boards);

    expect([codes, ids, labels, names, numbers].map(({ length }) => length)).toStrictEqual([2, 2, 2, 2, 2]);
    expect(ids).toStrictEqual(expect.arrayContaining([FIRST_ID, SECOND_ID]));
    expect(names).toStrictEqual(expect.arrayContaining(["Roadmap", null]));
    expect(codes).toStrictEqual(expect.arrayContaining(["NULL", "a,b"]));
    expect(numbers).toStrictEqual(expect.arrayContaining([1, 2]));
    expect(labels).toStrictEqual(expect.arrayContaining([`board:${FIRST_ID}`, `board:${SECOND_ID}`]));
  });

  itWithDatabase("answers an empty array for no rows", async ({ database: { db } }) => {
    const boards = await createBoards(db);

    expect(await readColumns(boards)).toStrictEqual({ codes: [], ids: [], labels: [], names: [], numbers: [] });
  });

  itWithDatabase("collects an enum that is cast to text", async ({ database: { db } }) => {
    await db.schema.createType("mood").asEnum(["calm", "busy"]).execute();
    await db.schema
      .createTable("days")
      .addColumn("mood", sql`mood`)
      .execute();
    const days = db.$extendTables<{ days: { mood: Nullable<"busy" | "calm"> } }>();
    await days
      .insertInto("days")
      .values([{ mood: "busy" }, { mood: null }])
      .execute();

    const { moods } = await days
      .selectFrom("days")
      .select((eb) => arrayAgg(eb.cast<Nullable<string>>("mood", "text")).as("moods"))
      .executeTakeFirstOrThrow();

    expect(moods).toStrictEqual(expect.arrayContaining(["busy", null]));
    expect(moods).toHaveLength(2);
  });

  // The pool that applications use reads these types itself. The pool of the testkit does not.
  itWithDatabase("reads each element as createPool reads the type", async ({ database }) => {
    const { connection } = database;
    await database.db.schema
      .createTable("readings")
      .addColumn("total", "bigint")
      .addColumn("amount", "numeric")
      .addColumn("seen", "timestamp")
      .addColumn("detail", "jsonb")
      .execute();
    const pool = createPool({
      connection: {
        database: connection.database,
        host: connection.host,
        port: connection.port,
        ssl: false,
        user: connection.user
      },
      limits,
      password: async () => connection.password
    });
    const db = new Kysely<{ readings: Readings }>({ dialect: new PostgresDialect({ pool }) });

    try {
      const seen = new Date("2026-01-02T03:04:05");
      await db
        .insertInto("readings")
        .values([
          { amount: AMOUNT, detail: { level: 1 }, seen, total: TOTAL },
          { amount: null, detail: null, seen: null, total: null }
        ])
        .execute();
      // Past what a number holds exactly, so it is rounded like a single bigint.
      await db
        .insertInto("readings")
        .values((eb) => ({
          amount: null,
          detail: null,
          seen: null,
          total: eb.cast<number>(eb.val("9007199254740993"), "int8")
        }))
        .execute();

      const collected = await db
        .selectFrom("readings")
        .select((eb) => [
          arrayAgg(eb.ref("total")).as("totals"),
          arrayAgg(eb.ref("amount")).as("amounts"),
          arrayAgg(eb.ref("seen")).as("times"),
          arrayAgg(eb.ref("detail")).as("details")
        ])
        .executeTakeFirstOrThrow();

      expect(collected.totals).toStrictEqual(expect.arrayContaining([TOTAL, null, Number.MAX_SAFE_INTEGER + 1]));
      expect(collected.amounts).toStrictEqual(expect.arrayContaining([AMOUNT, null]));
      expect(collected.times).toStrictEqual(expect.arrayContaining([seen, null]));
      expect(collected.details).toStrictEqual(expect.arrayContaining([{ level: 1 }, null]));
    } finally {
      const disconnected = whenDisconnected(pool);
      await db.destroy();
      await disconnected;
    }
  });

  itWithDatabase("collects what a write returns", async ({ database: { db } }) => {
    const boards = await createBoards(db);
    await boards.insertInto("boards").values({ code: "a", id: FIRST_ID, name: null, number: 1 }).execute();
    const remove = () =>
      boards
        .with("removed", (qb) => qb.deleteFrom("boards").returning("id"))
        .selectFrom("removed")
        .select((eb) => arrayAgg(eb.ref("id")).as("ids"))
        .executeTakeFirstOrThrow();

    expect(await remove()).toStrictEqual({ ids: [FIRST_ID] });
    expect(await remove()).toStrictEqual({ ids: [] });
  });
});
