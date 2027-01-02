// A start compares the policies as Postgres prints them with what the track declares, and refuses any difference.
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { Kysely, PostgresDialect, type RawBuilder, sql } from "kysely";
import { Pool } from "pg";
import { describe, expect } from "vite-plus/test";

import { reconcileModes } from "../tenants/storageHooks";
import { componentTenancies, defineComponentDescriptor } from "../tracks/componentDescriptor";
import { prepareStorage } from "../tracks/prepareStorage";
import { BOARDS_SCHEMA, BOARDS_TRACK, boardsTrack, startBoards, itWithBoards } from "./boards.testUtils";
import { defineNamedRows, namedModes } from "./defineNamedRows";
import { protectNamedRows } from "./protectNamedRows";

const table = (name: string) => sql.id(BOARDS_SCHEMA, name);

// Postgres cannot alter a policy into a restrictive one, so this drops it and creates it again with its own expressions.
const makeBoardPolicyRestrictive = sql`
  do $$
  declare found record;
  begin
    select qual, with_check into found from pg_policies
      where schemaname = '${sql.raw(BOARDS_SCHEMA)}' and policyname = 'named_board_ids';
    drop policy named_board_ids on ${table("boards")};
    execute format(
      'create policy named_board_ids on ${table("boards")} as restrictive using (%s) with check (%s)',
      found.qual,
      found.with_check
    );
  end
  $$
`;

const KEYWORDS_SCHEMA = "keywords";

// Every column here is a word that Postgres prints in quotes.
const keywordRows = defineNamedRows({
  inTransaction: namedModes.replace,
  names: { ids: "uuid", parents: "uuid", shared: "flag", subjects: "varchar" },
  schema: KEYWORDS_SCHEMA,
  tables: {
    entries: [
      { column: "order", named: "ids", writesAlsoMatch: [{ column: "select", named: "parents" }] },
      { column: "user", command: "select", named: "subjects" },
      { named: "shared", whereNull: "group" }
    ]
  }
});

const keywordTrack = defineComponentDescriptor({
  name: "keywords",
  namedRows: keywordRows.policies,
  provider: {
    getMigrations: async () => ({
      "1798000000000_keywords": {
        up: async (db: Kysely<unknown>) => {
          await db.schema.createSchema(KEYWORDS_SCHEMA).execute();
          await db.schema
            .withSchema(KEYWORDS_SCHEMA)
            .createTable("entries")
            .addColumn("order", "uuid")
            .addColumn("select", "uuid")
            .addColumn("user", "varchar(64)")
            .addColumn("group", "uuid")
            .execute();

          for (const [name, policies] of Object.entries(keywordRows.policies.tables)) {
            await protectNamedRows({ db, policies, schema: KEYWORDS_SCHEMA, table: name });
          }
        }
      }
    })
  },
  schema: KEYWORDS_SCHEMA,
  tenancy: componentTenancies.instance
});

const PEOPLE_SCHEMA = "people";

const peopleRows = defineNamedRows({
  inTransaction: namedModes.replace,
  names: { subjects: "varchar" },
  schema: PEOPLE_SCHEMA,
  tables: {
    contacts: [{ column: "subject", named: "subjects" }],
    members: [{ column: "subject", named: "subjects" }]
  }
});

// One list protects a `text` column and a `varchar` column of the same name, which Postgres prints differently.
const peopleTrack = defineComponentDescriptor({
  name: "people",
  namedRows: peopleRows.policies,
  provider: {
    getMigrations: async () => ({
      "1798000000000_people": {
        up: async (db: Kysely<unknown>) => {
          await db.schema.createSchema(PEOPLE_SCHEMA).execute();

          const { schema } = db.withSchema(PEOPLE_SCHEMA);

          await schema.createTable("contacts").addColumn("subject", "text").execute();
          await schema.createTable("members").addColumn("subject", "varchar(64)").execute();

          for (const [name, policies] of Object.entries(peopleRows.policies.tables)) {
            await protectNamedRows({ db, policies, schema: PEOPLE_SCHEMA, table: name });
          }
        }
      }
    })
  },
  schema: PEOPLE_SCHEMA,
  tenancy: componentTenancies.instance
});

const startPeople = ({ db, mode }: { db: Kysely<unknown>; mode: "apply" | "check" }) =>
  prepareStorage({ components: [peopleTrack], db, mode: reconcileModes[mode], scoping: null });

// `session` opens a login's new session with these statements run first, as a setting of its database or role would.
const itWithDatabaseSettings = itWithBoards.extend<{
  session: (settings: ReadonlyArray<RawBuilder<unknown>>) => Promise<Kysely<unknown>>;
}>({
  session: async ({ database }, use) => {
    const pool = new Pool({ ...database.connection, max: 1 });
    const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });

    // The database is dropped with force, which can end a connection that the destroyed pool has not closed yet.
    pool.on("error", () => undefined);

    await use(async (settings) => {
      for (const setting of settings) {
        await setting.execute(db);
      }

      return db;
    });
    await db.destroy();
  }
});

describe("a start of a track with named rows", () => {
  itWithBoards("accepts the tables as its migration protected them", async ({ owner }) => {
    const results = [await startBoards({ db: owner, mode: "apply" }), await startBoards({ db: owner, mode: "check" })];

    expect(results.map((result) => result.ok)).toStrictEqual([true, true]);
  });

  itWithDatabase(
    "accepts columns that are keywords, and still refuses a changed policy on them",
    async ({ database: { db } }) => {
      const start = (mode: "apply" | "check") =>
        prepareStorage({ components: [keywordTrack], db, mode: reconcileModes[mode], scoping: null });

      const installed = [await start("apply"), await start("check")];

      await sql`alter policy named_ids on ${sql.id(KEYWORDS_SCHEMA, "entries")} using (true)`.execute(db);

      expect({ altered: await start("check"), installed: installed.map((result) => result.ok) }).toMatchObject({
        altered: { code: "row_security_mismatch", ok: false },
        installed: [true, true]
      });
    }
  );

  itWithDatabase("accepts a list of text values on a text column", async ({ database: { db } }) => {
    const results = [await startPeople({ db, mode: "apply" }), await startPeople({ db, mode: "check" })];

    expect(results.map((result) => result.ok)).toStrictEqual([true, true]);
  });

  itWithDatabase("refuses a changed policy on a text column", async ({ database: { db } }) => {
    await startPeople({ db, mode: "apply" });
    await sql`alter policy named_subjects on ${sql.id(PEOPLE_SCHEMA, "contacts")} using (subject <> '')`.execute(db);

    expect(await startPeople({ db, mode: "check" })).toMatchObject({ code: "row_security_mismatch", ok: false });
  });

  itWithBoards.for<[string, RawBuilder<unknown>]>([
    ["row level security is off", sql`alter table ${table("boards")} disable row level security`],
    ["it is off on a table without policies", sql`alter table ${table("audit_entries")} disable row level security`],
    ["a policy is missing", sql`drop policy named_public_notices on ${table("notices")}`],
    ["a policy is wider", sql`alter policy named_board_ids on ${table("boards")} using (true)`],
    ["a written row is checked less", sql`alter policy named_board_ids on ${table("boards")} with check (true)`],
    ["there is another policy", sql`create policy extra on ${table("audit_entries")} using (true)`],
    ["a table is not in the list", sql`create table ${table("drafts")} (id uuid)`],
    ["an unlisted table has the name of an inherited key", sql`create table ${table("constructor")} (id uuid)`],
    ["a listed table does not exist", sql`drop table ${table("settings")}`],
    ["there is a view", sql`create view ${table("listing")} as select 1 as one`],
    ["there is a materialized view", sql`create materialized view ${table("listing")} as select 1 as one`],
    ["there is a partitioned table", sql`create table ${table("events")} (id uuid) partition by list (id)`],
    ["a policy applies to one role only", sql`alter policy named_board_ids on ${table("boards")} to pg_monitor`],
    ["a policy is restrictive", makeBoardPolicyRestrictive]
  ])("is refused when %s, and repairs nothing", async ([_case, change], { owner }) => {
    await change.execute(owner);

    const results = [await startBoards({ db: owner, mode: "apply" }), await startBoards({ db: owner, mode: "check" })];
    const refusal = { code: "row_security_mismatch", ok: false, tracks: [BOARDS_TRACK] };

    expect(results).toStrictEqual([refusal, refusal]);
  });

  // Postgres prints a policy after the settings of the session that asks.
  itWithDatabaseSettings.for<[string, RawBuilder<unknown>[]]>([
    ["quote_all_identifiers", [sql`set quote_all_identifiers = on`]],
    [
      "a search_path that hides a function of the policies",
      [
        sql`create function public.current_setting(text) returns text language sql as 'select $1'`,
        sql`set search_path = public, pg_catalog`
      ]
    ]
  ])(
    "accepts its tables, and still refuses a changed policy, with %s",
    async ([_case, settings], { owner, session }) => {
      const db = await session(settings);
      const accepted = await startBoards({ db, mode: "check" });

      await sql`alter policy named_board_ids on ${table("boards")} using (true)`.execute(owner);

      expect({ accepted: accepted.ok, altered: await startBoards({ db, mode: "check" }) }).toMatchObject({
        accepted: true,
        altered: { code: "row_security_mismatch", ok: false }
      });
    }
  );

  itWithBoards("leaves the settings of a transaction that it starts in as they were", async ({ owner }) => {
    const seen = await owner.transaction().execute(async (tx) => {
      // In this order: quote_all_identifiers also quotes the value of a later search_path.
      await sql`set local search_path = public`.execute(tx);
      await sql`set local quote_all_identifiers = on`.execute(tx);
      const result = await startBoards({ db: tx, mode: "check" });
      const after = await tx
        .selectNoFrom((eb) => [
          eb.fn<string>("current_setting", [eb.val("quote_all_identifiers")]).as("quoteAll"),
          eb.fn<string>("current_setting", [eb.val("search_path")]).as("searchPath")
        ])
        .executeTakeFirstOrThrow();

      return { after, ok: result.ok };
    });

    expect(seen).toStrictEqual({ after: { quoteAll: "on", searchPath: "public" }, ok: true });
  });

  itWithBoards("checks the policies after the reconcile of its scoping", async ({ owner }) => {
    const result = await prepareStorage({
      components: [boardsTrack],
      db: owner,
      mode: reconcileModes.apply,
      scoping: {
        reconcile: async ({ db }) => {
          await sql`alter policy named_board_ids on ${table("boards")} using (true)`.execute(db);

          return { ok: true };
        },
        track: defineComponentDescriptor({
          name: "tenancy_fixture",
          provider: { getMigrations: async () => ({}) },
          schema: "tenancy_fixture",
          tenancy: componentTenancies.instance
        }),
        wrapMigrations: (provider) => provider
      }
    });

    expect(result).toStrictEqual({ code: "row_security_mismatch", ok: false, tracks: [BOARDS_TRACK] });
  });

  itWithBoards("is not checked when the database is ahead of the code", async ({ owner }) => {
    await sql`drop table ${table("settings")}`.execute(owner);

    const older = { ...boardsTrack, provider: { getMigrations: async () => ({}) } };
    const result = await prepareStorage({
      components: [older],
      db: owner,
      mode: reconcileModes.check,
      scoping: null
    });

    expect(result).toMatchObject({ ok: true, state: "databaseAhead" });
  });
});
