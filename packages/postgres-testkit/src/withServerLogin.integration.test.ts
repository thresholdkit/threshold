// What a login that does not own the tables reads and may change under row level security, and that its role is gone
// afterwards, show only in PostgreSQL.
import { type Kysely, sql } from "kysely";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import type { TestDatabase } from "./databaseHandle";

import { createItWithServerLogin } from "./itWithDatabase";
import { withServerLogin } from "./withServerLogin";
import { withTestDatabase } from "./withTestDatabase";

const LIBRARY_SCHEMA = "library";
const INSUFFICIENT_PRIVILEGE = "42501";

type Books = { books: { shelf: string; title: string } };

const booksOf = (db: Kysely<unknown>) => db.$extendTables<Books>().withSchema(LIBRARY_SCHEMA);

const titlesOf = async (db: Kysely<unknown>) => {
  const rows = await booksOf(db).selectFrom("books").select("title").orderBy("title").execute();

  return rows.map(({ title }) => title);
};

const failureCodeOf = async (statement: Promise<unknown>) => {
  try {
    await statement;

    return null;
  } catch (error) {
    return z.object({ code: z.string() }).parse(error).code;
  }
};

const createLibrary = async ({ db }: TestDatabase) => {
  const books = sql.id(LIBRARY_SCHEMA, "books");

  await db.schema.createSchema(LIBRARY_SCHEMA).execute();
  await db.schema
    .withSchema(LIBRARY_SCHEMA)
    .createTable("books")
    .addColumn("title", "text")
    .addColumn("shelf", "text")
    .execute();
  await booksOf(db)
    .insertInto("books")
    .values([
      { shelf: "open", title: "Atlas" },
      { shelf: "closed", title: "Ledger" }
    ])
    .execute();
  await sql`alter table ${books} enable row level security`.execute(db);
  await sql`create policy open_shelf on ${books} using (shelf = 'open')`.execute(db);
};

const itWithLibrary = createItWithServerLogin({ prepare: createLibrary, schemas: [LIBRARY_SCHEMA] });

describe("the server login", () => {
  itWithLibrary("reads and writes only what the policy allows", async ({ database, server }) => {
    const deleted = await booksOf(server.db).deleteFrom("books").returning("title").execute();
    const inserted = await failureCodeOf(
      booksOf(server.db).insertInto("books").values({ shelf: "closed", title: "Diary" }).execute()
    );

    expect({ deleted, inserted, owner: await titlesOf(database.db) }).toStrictEqual({
      deleted: [{ title: "Atlas" }],
      inserted: INSUFFICIENT_PRIVILEGE,
      owner: ["Ledger"]
    });
  });

  itWithLibrary("cannot change the tables or lift their protection", async ({ server }) => {
    const books = sql.id(LIBRARY_SCHEMA, "books");
    const statements = [
      sql`alter table ${books} disable row level security`,
      sql`drop policy open_shelf on ${books}`,
      sql`alter table ${books} add column note text`,
      sql`truncate ${books}`,
      sql`drop table ${books}`,
      sql`create table ${sql.id(LIBRARY_SCHEMA, "notes")} (body text)`
    ];

    for (const statement of statements) {
      expect(await failureCodeOf(statement.execute(server.db))).toBe(INSUFFICIENT_PRIVILEGE);
    }

    expect(await titlesOf(server.db)).toStrictEqual(["Atlas"]);
  });

  itWithLibrary("uses a table and its sequence that were created after the login", async ({ database, server }) => {
    type Visits = { visits: { id: number | undefined; visitor: string } };

    await database.db.schema
      .withSchema(LIBRARY_SCHEMA)
      .createTable("visits")
      .addColumn("id", "serial")
      .addColumn("visitor", "text")
      .execute();

    const visits = server.db.$extendTables<Visits>().withSchema(LIBRARY_SCHEMA);

    await visits.insertInto("visits").values({ id: undefined, visitor: "Robin" }).execute();

    expect(await visits.selectFrom("visits").selectAll().execute()).toStrictEqual([{ id: 1, visitor: "Robin" }]);
  });
});

describe("withServerLogin", () => {
  const loginOnce = () =>
    withTestDatabase(async (database) => {
      await createLibrary(database);

      const role = await withServerLogin({
        database,
        schemas: [LIBRARY_SCHEMA],
        work: async (server) => {
          expect(await titlesOf(server.db)).toStrictEqual(["Atlas"]);

          return server.connection.user;
        }
      });
      const left = await sql`select rolname from pg_catalog.pg_roles where rolname = ${role}`.execute(database.db);

      return { left: left.rows, role };
    });

  it("gives databases that run in parallel their own roles and drops them", async () => {
    const [first, second] = await Promise.all([loginOnce(), loginOnce()]);

    expect([first.left, second.left]).toStrictEqual([[], []]);
    expect(first.role).not.toBe(second.role);
  });

  const fail = () => {
    throw new Error("work failed");
  };

  it.for([
    { failingWork: async () => fail(), failure: "rejects" },
    { failingWork: fail, failure: "throws before it returns a promise" }
  ])("drops the role when the work $failure", async ({ failingWork }) => {
    await withTestDatabase(async (database) => {
      let role = "";

      await expect(
        withServerLogin({
          database,
          schemas: [],
          work: (server) => {
            role = server.connection.user;

            return failingWork();
          }
        })
      ).rejects.toThrow("work failed");

      const left = await sql`select rolname from pg_catalog.pg_roles where rolname = ${role}`.execute(database.db);

      expect([role.startsWith("server_"), left.rows]).toStrictEqual([true, []]);
    });
  });
});
