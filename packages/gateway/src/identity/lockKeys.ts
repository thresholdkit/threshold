import type { Transaction } from "kysely";

import { match } from "ts-pattern";

import { gatewayTables } from "../database/gatewayTables";
import { isStillLiveKey } from "./isLiveKey";
import { isKeySubject, isUserSubject, keyIdFrom, type Subject, subjectPrefixes } from "./subject";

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
  subjects: readonly Subject[];
  tx: Transaction<unknown>;
}): Promise<ReadonlySet<Subject>> => {
  const { keyIds, users } = splitSubjects(subjects);

  if (keyIds.length === 0) {
    return new Set(users);
  }

  const locked = await gatewayTables(tx)
    .selectFrom("keys")
    .select("id")
    .where((eb) => eb("id", "=", eb.fn.any(eb.val(keyIds))))
    .orderBy("id")
    .forNoKeyUpdate()
    .execute();

  if (locked.length === 0) {
    return new Set(users);
  }

  const lockedIds = locked.map(({ id }) => id);
  const live = await gatewayTables(tx)
    .selectFrom("keys")
    .select((eb) =>
      eb(eb.val<string>(subjectPrefixes.key), "||", eb.cast<string>("id", "text")).$castTo<Subject>().as("subject")
    )
    .where((eb) => eb("id", "=", eb.fn.any(eb.val(lockedIds))))
    .where(isStillLiveKey)
    .execute();

  return new Set([...users, ...live.map(({ subject }) => subject)]);
};
