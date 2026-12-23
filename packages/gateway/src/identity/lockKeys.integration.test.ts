// Only a server shows that lockKeys takes as many keys as a leaked key can create: a statement has a 16-bit count of
// its parameters.
import type { Kysely } from "kysely";

import { prepareStorage } from "@thresholdkit/postgres";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { describe, expect } from "vite-plus/test";

import { gatewayTables } from "../database/gatewayTables";
import { gatewayTrack } from "../database/gatewayTrack";
import { KEY_PREFIX, lockKeys } from "./lockKeys";
import { subjectSchema } from "./subject";

// One more than the count of parameters can hold.
const KEY_COUNT = 65_536;

const insertKeys = async (db: Kysely<unknown>) =>
  gatewayTables(db)
    .insertInto("keys")
    .columns(["key_hash", "name"])
    .expression((eb) =>
      eb
        .selectFrom(eb.fn<{ n: number }>("generate_series", [eb.lit(1), eb.lit(KEY_COUNT)]).as("n"))
        .select((series) => [
          series.fn<Buffer>("sha256", [series.fn("int4send", ["n.n"])]).as("key_hash"),
          series.val("bulk").as("name")
        ])
    )
    .returning("id")
    .execute();

describe("lockKeys against Postgres", () => {
  itWithDatabase(
    "takes more keys than a statement can have parameters, and leaves out the revoked one",
    async ({ database: { db } }) => {
      expect(await prepareStorage({ components: [gatewayTrack], db, mode: "apply", scoping: null })).toMatchObject({
        ok: true
      });
      const inserted = await insertKeys(db);
      const subjects = inserted.map(({ id }) => subjectSchema.parse(`${KEY_PREFIX}${id}`));
      const [revoked = "user:none"] = subjects;
      await gatewayTables(db)
        .updateTable("keys")
        .set({ revoked_at: new Date() })
        .where("id", "=", revoked.slice(KEY_PREFIX.length))
        .execute();

      const live = await db.transaction().execute(async (tx) => lockKeys({ subjects, tx }));

      expect(live.size).toBe(KEY_COUNT - 1);
      expect(live.has(revoked)).toBe(false);
    }
  );
});
