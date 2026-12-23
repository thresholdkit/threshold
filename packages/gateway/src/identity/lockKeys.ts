import type { Transaction } from "kysely";

import type { Subject } from "./subject";

import { gatewayTables } from "../database/gatewayTables";
import { isStillLiveKey } from "./isLiveKey";

export const KEY_PREFIX = "key:";

// Locks the rows of the keys among `subjects`, all in one statement and by id, so writes that name the same keys cannot
// deadlock, and a revocation waits or is seen. Returns the subjects that may still act: the live ones among those keys,
// and every user, who has no row to lock. Expiry is judged by a second statement, once every lock is held.
export const lockKeys = async ({
  subjects,
  tx
}: {
  subjects: readonly Subject[];
  tx: Transaction<unknown>;
}): Promise<ReadonlySet<Subject>> => {
  const keyIds = subjects.flatMap((subject) =>
    subject.startsWith(KEY_PREFIX) ? [subject.slice(KEY_PREFIX.length)] : []
  );
  const users = subjects.filter((subject) => !subject.startsWith(KEY_PREFIX));

  if (keyIds.length === 0) {
    return new Set(users);
  }

  const locked = await gatewayTables(tx)
    .selectFrom("keys")
    .select("id")
    .where("id", "in", keyIds)
    .orderBy("id")
    .forNoKeyUpdate()
    .execute();

  if (locked.length === 0) {
    return new Set(users);
  }

  const live = await gatewayTables(tx)
    .selectFrom("keys")
    .select((eb) => eb(eb.val(KEY_PREFIX), "||", eb.cast<string>("id", "text")).$castTo<Subject>().as("subject"))
    .where(
      "id",
      "in",
      locked.map(({ id }) => id)
    )
    .where(isStillLiveKey)
    .execute();

  return new Set([...users, ...live.map(({ subject }) => subject)]);
};
