import { Kysely, PostgresDialect } from "kysely";
import { describe, expect, it } from "vite-plus/test";

import { createRecordingPool } from "../recordingPool.testUtils";
import { advisoryLockModes, tryTransactionLock } from "./advisoryLocks";

const JOBS_CLASS = 3;
const JOBS_KEY = 7;

const setup = ({ acquired }: { acquired: readonly boolean[] }) => {
  const answers = [...acquired];
  const { pool, queries } = createRecordingPool({ respond: () => [{ acquired: answers.shift() }] });
  const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });

  return { db, queries };
};

describe("tryTransactionLock", () => {
  it("exclusive compiles to one two-int try-lock", async () => {
    const { db, queries } = setup({ acquired: [true] });

    const acquired = await tryTransactionLock({ key: [2, 0], mode: advisoryLockModes.exclusive, tx: db });

    expect(acquired).toBe(true);
    expect(queries).toStrictEqual([
      { parameters: [2, 0], sql: 'select pg_try_advisory_xact_lock($1, $2) as "acquired"' }
    ]);
  });

  it("shared compiles to the shared variant", async () => {
    const { db, queries } = setup({ acquired: [true] });

    await tryTransactionLock({ key: [JOBS_CLASS, JOBS_KEY], mode: advisoryLockModes.shared, tx: db });

    expect(queries).toStrictEqual([
      { parameters: [JOBS_CLASS, JOBS_KEY], sql: 'select pg_try_advisory_xact_lock_shared($1, $2) as "acquired"' }
    ]);
  });

  it("returns false when the lock is held", async () => {
    const { db } = setup({ acquired: [false] });

    await expect(tryTransactionLock({ key: [2, 0], mode: advisoryLockModes.exclusive, tx: db })).resolves.toBe(false);
  });
});
