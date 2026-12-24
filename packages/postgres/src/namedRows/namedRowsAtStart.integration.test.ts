// A start compares the policies as Postgres prints them with what the track declares, and refuses any difference.
import { sql } from "kysely";
import { describe, expect, it } from "vite-plus/test";

import { reconcileModes } from "../tenants/storageHooks";
import { prepareStorage } from "../tracks/prepareStorage";
import { BOARDS_SCHEMA, BOARDS_TRACK, boardsTrack, startBoards, withBoards } from "./boards.testUtils";

const table = (name: string) => `${BOARDS_SCHEMA}.${name}`;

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
