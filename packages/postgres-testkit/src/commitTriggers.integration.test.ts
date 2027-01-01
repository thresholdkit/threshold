// A hold or a refusal of commits on PostgreSQL: when its table is missing, the function it made is not left behind, so the
// same name can be held on a table that exists.
import { describe, expect } from "vite-plus/test";

import { holdCommits, refuseCommits } from "./commitTriggers";
import { createItWithDatabase } from "./itWithDatabase";

const TRIGGER = "commit_trigger_test";
const LOCK_KEY = 4712;

const itWithMarkerTable = createItWithDatabase(async ({ db }) => {
  await db.schema
    .createTable("marker")
    .addColumn("name", "text", (column) => column.notNull())
    .execute();
});

describe("holdCommits and refuseCommits on PostgreSQL", () => {
  itWithMarkerTable(
    "leave no function when the table is missing, so the name can hold another table",
    async ({ database }) => {
      await expect(
        holdCommits({ db: database.db, lockKey: LOCK_KEY, name: TRIGGER, schema: "public", table: "missing" })
      ).rejects.toThrow('relation "public.missing" does not exist');

      await expect(
        holdCommits({ db: database.db, lockKey: LOCK_KEY, name: TRIGGER, schema: "public", table: "marker" })
      ).resolves.toBeUndefined();
    }
  );

  itWithMarkerTable(
    "leave no function when the table is missing, so the name can refuse another table",
    async ({ database }) => {
      await expect(
        refuseCommits({ db: database.db, name: TRIGGER, schema: "public", table: "missing" })
      ).rejects.toThrow('relation "public.missing" does not exist');

      await expect(
        refuseCommits({ db: database.db, name: TRIGGER, schema: "public", table: "marker" })
      ).resolves.toBeUndefined();
    }
  );
});
