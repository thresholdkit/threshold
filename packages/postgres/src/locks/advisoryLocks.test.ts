import { Kysely, PostgresDialect } from "kysely";
import { describe, expect, it } from "vite-plus/test";

import { createRecordingPool } from "../testing/recordingPool.testUtils";
import { advisoryLockModes, tryTransactionLock } from "./advisoryLocks";
import { createLockKey, lockClasses } from "./lockRegistry";

const KEY_ID = 7;

const keyOf = ({ lockClass }: { lockClass: number }) => {
  const result = createLockKey({ id: KEY_ID, lockClass });

  if (!result.ok) {
    throw new TypeError(result.code);
  }

  return result.key;
};

const setup = ({ acquired }: { acquired: readonly boolean[] }) => {
  const answers = [...acquired];
  const { pool, queries } = createRecordingPool({ respond: () => [{ acquired: answers.shift() }] });
  const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });

  return { db, queries };
};

describe("tryTransactionLock", () => {
  it("exclusive compiles to one two-int try-lock", async () => {
    const { db, queries } = setup({ acquired: [true] });

    const acquired = await tryTransactionLock({
      key: keyOf({ lockClass: lockClasses.catalog }),
      mode: advisoryLockModes.exclusive,
      tx: db
    });

    expect(acquired).toBe(true);
    expect(queries).toStrictEqual([
      { parameters: [lockClasses.catalog, KEY_ID], sql: 'select pg_try_advisory_xact_lock($1, $2) as "acquired"' }
    ]);
  });

  it("shared compiles to the shared variant", async () => {
    const { db, queries } = setup({ acquired: [true] });

    await tryTransactionLock({ key: keyOf({ lockClass: lockClasses.jobs }), mode: advisoryLockModes.shared, tx: db });

    expect(queries).toStrictEqual([
      { parameters: [lockClasses.jobs, KEY_ID], sql: 'select pg_try_advisory_xact_lock_shared($1, $2) as "acquired"' }
    ]);
  });

  it("returns false when the lock is held", async () => {
    const { db } = setup({ acquired: [false] });

    await expect(
      tryTransactionLock({ key: keyOf({ lockClass: lockClasses.catalog }), mode: advisoryLockModes.exclusive, tx: db })
    ).resolves.toBe(false);
  });
});
