// Only a server shows which advisory locks can be held at once, and that a lock taken by its bare numbers, as another
// version takes it during a rolling deploy, is the same lock.
import type { ControlledTransaction } from "kysely";

import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { describe, expect } from "vite-plus/test";

import { advisoryLockModes, tryTransactionLock } from "./advisoryLocks";
import { catalogLockKey, instanceGateLockKey, serverRightsLockKey } from "./constantLockKeys";
import { instanceGate } from "./instanceGate";

// Each call of `begin` opens a transaction on a connection of its own; the ones still open are rolled back at the end.
const itWithTransactions = itWithDatabase.extend<{ begin: () => Promise<ControlledTransaction<unknown>> }>({
  begin: async ({ database: { db } }, use) => {
    const transactions: ControlledTransaction<unknown>[] = [];

    await use(async () => {
      const tx = await db.startTransaction().execute();
      transactions.push(tx);

      return tx;
    });

    for (const tx of transactions.filter(({ isCommitted, isRolledBack }) => !isCommitted && !isRolledBack)) {
      await tx.rollback().execute();
    }
  }
});

const tryExclusive = (tx: ControlledTransaction<unknown>) =>
  tryTransactionLock({ key: instanceGateLockKey, mode: advisoryLockModes.exclusive, tx });

describe("advisory locks against Postgres", () => {
  // The numbers are what released versions lock, so they are written out.
  itWithTransactions.for([
    { classId: 1, key: instanceGateLockKey, name: "instance gate" },
    { classId: 2, key: catalogLockKey, name: "catalog lock" },
    { classId: 4, key: serverRightsLockKey, name: "server rights lock" }
  ])("respect the $name that another version holds", async ({ classId, key }, { begin }) => {
    const older = await begin();
    await older.selectNoFrom((eb) => eb.fn("pg_advisory_xact_lock", [eb.lit(classId), eb.lit(0)]).as("held")).execute();

    expect(await tryTransactionLock({ key, mode: advisoryLockModes.exclusive, tx: await begin() })).toBe(false);
  });

  itWithTransactions("share a lock between shared holders", async ({ begin }) => {
    const taken = [
      await instanceGate.tryShared({ tx: await begin() }),
      await instanceGate.tryShared({ tx: await begin() })
    ];

    expect(taken).toStrictEqual([true, true]);
  });

  itWithTransactions.for(Object.values(advisoryLockModes))(
    "refuse an exclusive lock while a %s holder has it",
    async (mode, { begin }) => {
      await tryTransactionLock({ key: instanceGateLockKey, mode, tx: await begin() });

      expect(await tryExclusive(await begin())).toBe(false);
    }
  );

  itWithTransactions("refuse a shared lock while it is held exclusively", async ({ begin }) => {
    await tryExclusive(await begin());

    expect(await instanceGate.tryShared({ tx: await begin() })).toBe(false);
  });

  itWithTransactions.for([{ end: "commit" }, { end: "rollback" }] as const)(
    "free a lock at $end",
    async ({ end }, { begin }) => {
      const holder = await begin();
      const taken = await tryExclusive(holder);

      await holder[end]().execute();

      expect([taken, await tryExclusive(await begin())]).toStrictEqual([true, true]);
    }
  );
});
