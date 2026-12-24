import type { Kysely } from "kysely";

import { expect, vi } from "vite-plus/test";

const PG_CATALOG = "pg_catalog";

// Longer than the default, for a slow machine, and shorter than the timeout of an integration test.
export const BLOCKED_TIMEOUT_MS = 20_000;

export const sessionIdOf = async (session: Kysely<unknown>) => {
  const { pid } = await session
    .selectNoFrom((eb) => eb.fn<number>("pg_backend_pid", []).as("pid"))
    .executeTakeFirstOrThrow();

  return pid;
};

// Sessions of this database that wait for `pid`, in a statement that starts like `statement`, if one is given.
const readBlocked = ({ db, pid, statement = "" }: { db: Kysely<unknown>; pid: number; statement?: string }) =>
  db
    .withSchema(PG_CATALOG)
    .$extendTables<{ pg_stat_activity: { datname: string; pid: number; query: string } }>()
    .selectFrom("pg_stat_activity")
    .select("pid")
    .where((eb) => eb("datname", "=", eb.fn<string>("current_database", [])))
    .where("query", "like", `${statement}%`)
    .where((eb) => eb(eb.val(pid), "=", eb.fn<number>("any", [eb.fn("pg_blocking_pids", ["pid"])])))
    .execute();

type Blocked = { db: Kysely<unknown>; pid: number; statement?: string };

// True once exactly one session waits for `pid`, in a statement that starts like `statement`, if one is given. False
// once `isOver` says that there is nothing left to wait for.
const pollForBlocked = async ({ db, isOver, pid, statement }: Blocked & { isOver: () => boolean }) =>
  vi.waitFor(
    async () => {
      if (isOver()) {
        return false;
      }

      expect(await readBlocked({ db, pid, statement })).toHaveLength(1);

      return true;
    },
    { timeout: BLOCKED_TIMEOUT_MS }
  );

// Resolves once exactly one session waits for `pid`, in a statement that starts like `statement`, if one is given.
export const waitForBlocked = async (blocked: Blocked) => {
  await pollForBlocked({ ...blocked, isOver: () => false });
};

// Holds `blocker` open until `work` waits for it, then runs `beforeCommit`, commits it
// and returns what `work` answered. Work that ends without having waited fails at once: with its own error if it has one.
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
  let ended = false;
  // Handled from the start, so work that fails before anything awaits it is not an unhandled rejection.
  const settled = Promise.allSettled([answered]).then(() => {
    ended = true;
  });

  try {
    if (!(await pollForBlocked({ db, isOver: () => ended, pid, statement }))) {
      // Throws the work's own error.
      await answered;
      throw new Error("The work ended without waiting for the blocker, so the two writers never met.");
    }

    await beforeCommit?.();
    await blocker.commit().execute();
  } finally {
    // Releases the waiting work, and waits for it, before the database is dropped. Its own failure is read below.
    if (!blocker.isCommitted) {
      await blocker.rollback().execute();
    }

    await settled;
  }

  return answered;
};
