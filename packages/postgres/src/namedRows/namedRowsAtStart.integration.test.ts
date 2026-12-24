// A start compares the policies as Postgres prints them with what the track declares, and refuses any difference.
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { type Kysely, sql } from "kysely";
import { describe, expect, it } from "vite-plus/test";

import { reconcileModes } from "../tenants/storageHooks";
import { componentTenancies, defineComponentDescriptor } from "../tracks/componentDescriptor";
import { prepareStorage } from "../tracks/prepareStorage";
import { BOARDS_SCHEMA, BOARDS_TRACK, boardsTrack, startBoards, withBoards } from "./boards.testUtils";
import { defineNamedRows, namedModes } from "./defineNamedRows";
import { protectNamedRows } from "./protectNamedRows";

const table = (name: string) => `${BOARDS_SCHEMA}.${name}`;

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

describe("a start of a track with named rows", () => {
  it("accepts the tables as its migration protected them", async () => {
    await withBoards(async ({ owner }) => {
      const results = [
        await startBoards({ db: owner, mode: "apply" }),
        await startBoards({ db: owner, mode: "check" })
      ];

      expect(results.map((result) => result.ok)).toStrictEqual([true, true]);
    });
  });

  it("accepts columns that are keywords, and still refuses a changed policy on them", async () => {
    await withTestDatabase(async ({ db }) => {
      const start = (mode: "apply" | "check") =>
        prepareStorage({ components: [keywordTrack], db, mode: reconcileModes[mode], scoping: null });

      const installed = [await start("apply"), await start("check")];

      await sql`alter policy named_ids on ${sql.id(KEYWORDS_SCHEMA, "entries")} using (true)`.execute(db);

      expect({ altered: await start("check"), installed: installed.map((result) => result.ok) }).toMatchObject({
        altered: { code: "row_security_mismatch", ok: false },
        installed: [true, true]
      });
    });
  });

  it.each([
    ["row level security is off", `alter table ${table("boards")} disable row level security`],
    ["it is off on a table without policies", `alter table ${table("audit_entries")} disable row level security`],
    ["a policy is missing", `drop policy named_public_notices on ${table("notices")}`],
    ["a policy is wider", `alter policy named_board_ids on ${table("boards")} using (true)`],
    ["a written row is checked less", `alter policy named_board_ids on ${table("boards")} with check (true)`],
    ["there is another policy", `create policy extra on ${table("audit_entries")} using (true)`],
    ["a table is not in the list", `create table ${table("drafts")} (id uuid)`],
    ["an unlisted table has the name of an inherited key", `create table ${table("constructor")} (id uuid)`],
    ["a listed table does not exist", `drop table ${table("settings")}`],
    ["there is a view", `create view ${table("listing")} as select 1 as one`]
  ])("is refused when %s, and repairs nothing", async (_case, change) => {
    await withBoards(async ({ owner }) => {
      await sql.raw(change).execute(owner);

      const results = [
        await startBoards({ db: owner, mode: "apply" }),
        await startBoards({ db: owner, mode: "check" })
      ];
      const refusal = { code: "row_security_mismatch", ok: false, tracks: [BOARDS_TRACK] };

      expect(results).toStrictEqual([refusal, refusal]);
    });
  });

  it("is not checked when the database is ahead of the code", async () => {
    await withBoards(async ({ owner }) => {
      await sql.raw(`drop table ${table("settings")}`).execute(owner);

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
});
