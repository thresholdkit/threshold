import type { ReadonlyList } from "@thresholdkit/utilities";
import type { Transaction } from "kysely";

import { arrayAgg, anyOf } from "@thresholdkit/postgres";
import { match } from "ts-pattern";

import { gatewayRows } from "../database/gatewayRows";
import { gatewayTables } from "../database/gatewayTables";
import { keySubject } from "./expressions/keySubject";
import { isStillLiveKey } from "./isLiveKey";
import { isKeySubject, isUserSubject, keyIdFrom, type Subject } from "./subject";

type SplitSubjects = { keyIds: string[]; users: Subject[] };

// A match, so that a new kind of subject does not compile until it is placed here.
const splitSubject = (subject: Subject) =>
  match(subject)
    .returnType<SplitSubjects>()
    .when(isKeySubject, (key) => ({ keyIds: [keyIdFrom(key)], users: [] }))
    .when(isUserSubject, (user) => ({ keyIds: [], users: [user] }))
    .exhaustive();

// The ids of the keys among `subjects`, and the users, who have no key.
export const splitSubjects = (subjects: Iterable<Subject>): SplitSubjects => {
  const split = [...subjects].map(splitSubject);

  return { keyIds: split.flatMap(({ keyIds }) => keyIds), users: split.flatMap(({ users }) => users) };
};

// Locks the rows of the keys among `subjects`, all in one statement and by id, so writes that name the same keys cannot
// deadlock, and a revocation waits or is seen. Returns the subjects that may still act: the live ones among those keys,
// and every user, who has no row to lock. Expiry is judged by a second statement, once every lock is held. The ids are
// one array parameter: a statement can have only 65,535 parameters, and whoever can create keys can create more.
export const lockKeys = async ({
  subjects,
  tx
}: {
  subjects: ReadonlyList<Subject>;
  tx: Transaction<unknown>;
}): Promise<ReadonlySet<Subject>> => {
  const { keyIds, users } = splitSubjects(subjects);

  if (keyIds.length === 0) {
    return new Set(users);
  }

  return gatewayRows.withNamed({
    db: tx,
    named: { key_ids: keyIds },
    run: async (named) => {
      // The lock is in a CTE because Postgres refuses it beside an aggregate.
      const { lockedIds } = await gatewayTables(named)
        .with("locked", (qb) =>
          qb.selectFrom("keys").select("id").where("id", "=", anyOf(keyIds)).orderBy("id").forNoKeyUpdate()
        )
        .selectFrom("locked")
        .select((eb) => arrayAgg(eb.ref("id")).as("lockedIds"))
        .executeTakeFirstOrThrow();

      if (lockedIds.length === 0) {
        return new Set(users);
      }

      const { live } = await gatewayTables(named)
        .selectFrom("keys")
        .select((eb) => arrayAgg(keySubject(eb.ref("id"))).as("live"))
        .where("id", "=", anyOf(lockedIds))
        .where(isStillLiveKey)
        .executeTakeFirstOrThrow();

      return new Set([...users, ...live]);
    }
  });
};
