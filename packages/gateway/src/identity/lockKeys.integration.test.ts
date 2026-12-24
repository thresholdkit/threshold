// Only a server shows that lockKeys takes as many keys as a leaked key can create: a statement has a 16-bit count of
// its parameters.
import type { Kysely } from "kysely";

import { arrayAgg } from "@thresholdkit/postgres";
import { describe, expect } from "vite-plus/test";

import { commitWhenBlocking } from "../access/blockedSessions.testUtils";
import { gatewayTables } from "../database/gatewayTables";
import { createItWithServer } from "../database/itWithServer.testUtils";
import { keySubject } from "./expressions/keySubject";
import { createKey, hashKey } from "./keyFormat";
import { lockKeys } from "./lockKeys";
import { createKeySubject, keyIdFrom } from "./subject";

// One more than the count of parameters can hold.
const KEY_COUNT = 65_536;

// The subjects of the new keys.
const insertKeys = async (db: Kysely<unknown>) => {
  const { subjects } = await gatewayTables(db)
    .with("added", (qb) =>
      qb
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
    )
    .selectFrom("added")
    .select((eb) => arrayAgg(keySubject(eb.ref("id"))).as("subjects"))
    .executeTakeFirstOrThrow();

  return subjects;
};

// The ids of four keys, in the order that Postgres sorts them in.
const FIRST_ID = "10000000-0000-4000-8000-000000000000";
const SECOND_ID = "20000000-0000-4000-8000-000000000000";
const THIRD_ID = "30000000-0000-4000-8000-000000000000";
const FOURTH_ID = "40000000-0000-4000-8000-000000000000";

// The ids of the keys that no other session has locked.
const readUnlockedIds = async (db: Kysely<unknown>) => {
  const { ids } = await gatewayTables(db)
    .with("unlocked", (qb) => qb.selectFrom("keys").select("id").forNoKeyUpdate().skipLocked())
    .selectFrom("unlocked")
    .select((eb) => arrayAgg(eb.ref("id")).as("ids"))
    .executeTakeFirstOrThrow();

  return ids;
};

const itWithKeys = createItWithServer(async () => {});

describe("lockKeys against Postgres", () => {
  itWithKeys("locks the keys in the order of their ids", async ({ database: { db }, server: { db: server } }) => {
    // Stored in an order that is neither ascending nor descending.
    await gatewayTables(db)
      .insertInto("keys")
      .values(
        [FOURTH_ID, SECOND_ID, THIRD_ID, FIRST_ID].map((id) => ({
          id,
          key_hash: hashKey(createKey().plaintext),
          name: "ordered"
        }))
      )
      .execute();
    const blocker = await db.startTransaction().execute();
    await gatewayTables(blocker).selectFrom("keys").select("id").where("id", "=", THIRD_ID).forNoKeyUpdate().execute();
    let unlocked: string[] = [];

    await commitWhenBlocking({
      beforeCommit: async () => {
        unlocked = await readUnlockedIds(db);
      },
      blocker,
      db,
      work: async () =>
        server.transaction().execute(async (tx) => {
          // An index scan sorts by id on its own. Without one, rows are read as they are stored.
          await tx
            .selectNoFrom((eb) =>
              eb.fn("set_config", [eb.val("enable_indexscan"), eb.val("off"), eb.lit(true)]).as("s")
            )
            .execute();
          const subjects = [FOURTH_ID, SECOND_ID, THIRD_ID, FIRST_ID].map((id) => createKeySubject(id));

          return lockKeys({ subjects, tx });
        })
    });

    // It took the two keys before the one that it waits for, and not the one after it.
    expect(unlocked).toStrictEqual([FOURTH_ID]);
  });

  itWithKeys(
    "takes more keys than a statement can have parameters, and leaves out the revoked one",
    async ({ database: { db }, server: { db: server } }) => {
      const subjects = await insertKeys(db);
      const [revoked = createKeySubject("none")] = subjects;
      await gatewayTables(db)
        .updateTable("keys")
        .set({ revoked_at: new Date() })
        .where("id", "=", keyIdFrom(revoked))
        .execute();

      const live = await server.transaction().execute(async (tx) => lockKeys({ subjects, tx }));

      expect(live.size).toBe(KEY_COUNT - 1);
      expect(live.has(revoked)).toBe(false);
    }
  );
});
