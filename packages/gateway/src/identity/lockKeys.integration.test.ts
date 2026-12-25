// Only a server shows the order in which lockKeys takes its row locks.
import type { Kysely } from "kysely";

import { arrayAgg } from "@thresholdkit/postgres";
import { describe, expect } from "vite-plus/test";

import { commitWhenBlocking } from "../access/blockedSessions.testUtils";
import { gatewayTables } from "../database/gatewayTables";
import { createItWithServer } from "../database/itWithServer.testUtils";
import { createKey, hashKey } from "./keyFormat";
import { lockKeys } from "./lockKeys";
import { createKeySubject } from "./subject";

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
});
