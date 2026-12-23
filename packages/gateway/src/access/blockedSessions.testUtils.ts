import type { Kysely, Transaction } from "kysely";

import { expect, vi } from "vite-plus/test";

// Longer than the default, for a slow machine, and shorter than the timeout of an integration test.
export const BLOCKED_TIMEOUT_MS = 20_000;

export const sessionIdOf = async (session: Transaction<unknown>) => {
  const { pid } = await session
    .selectNoFrom((eb) => eb.fn<number>("pg_backend_pid", []).as("pid"))
    .executeTakeFirstOrThrow();

  return pid;
};

// Sessions of this database that wait for `pid`, in a statement that starts like `statement`, if one is given.
const readBlocked = ({ db, pid, statement = "" }: { db: Kysely<unknown>; pid: number; statement?: string }) =>
  db
    .withSchema("pg_catalog")
    .$extendTables<{ pg_stat_activity: { datname: string; pid: number; query: string } }>()
    .selectFrom("pg_stat_activity")
    .select("pid")
    .where((eb) => eb("datname", "=", eb.fn<string>("current_database", [])))
    .where("query", "like", `${statement}%`)
    .where((eb) => eb(eb.val(pid), "=", eb.fn<number>("any", [eb.fn("pg_blocking_pids", ["pid"])])))
    .execute();

// Resolves once exactly one session waits for `pid`, in a statement that starts like `statement`, if one is given.
export const waitForBlocked = async ({
  db,
  pid,
  statement
}: {
  db: Kysely<unknown>;
  pid: number;
  statement?: string;
}) => {
  await vi.waitFor(
    async () => {
      expect(await readBlocked({ db, pid, statement })).toHaveLength(1);
    },
    { timeout: BLOCKED_TIMEOUT_MS }
  );
};

// Holds `blocker` open until `work` waits for it, then runs `beforeCommit`, commits it
// and returns what `work` answered.
export const commitWhenBlocking = async <Answer>({
  beforeCommit,
  blocker,
  db,
  statement,
  work
}: {
  beforeCommit?: () => Promise<unknown>;
  blocker: Awaited<ReturnType<ReturnType<Kysely<unknown>["startTransaction"]>["execute"]>>;
  db: Kysely<unknown>;
  statement?: string;
  work: () => Promise<Answer>;
}) => {
  const pid = await sessionIdOf(blocker);
  const answered = work();

  try {
    await waitForBlocked({ db, pid, statement });
    await beforeCommit?.();
    await blocker.commit().execute();
  } finally {
    // Releases the waiting work, and waits for it, before the database is dropped. Its own failure is read below.
    if (!blocker.isCommitted) {
      await blocker.rollback().execute();
    }

    await Promise.allSettled([answered]);
  }

  return answered;
};
