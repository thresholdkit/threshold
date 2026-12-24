// Only a server shows which advisory locks can be held at once.
import type { Transaction } from "kysely";

import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { describe, expect } from "vite-plus/test";

import { type AdvisoryLockMode, tryTransactionLock } from "./advisoryLocks";
import { instanceGateLockKey } from "./constantLockKeys";
import { instanceGate } from "./instanceGate";

describe("advisory locks against Postgres", () => {
  itWithDatabase(
    "share a lock between shared holders, give an exclusive one to nobody else, and free both at the end",
    async ({ database: { db } }) => {
      const tryLock = ({ mode, tx }: { mode: AdvisoryLockMode; tx: Transaction<unknown> }) =>
        tryTransactionLock({ key: instanceGateLockKey, mode, tx });
      const holder = await db.startTransaction().execute();
      const other = await db.startTransaction().execute();

      try {
        expect(await instanceGate.tryShared({ tx: holder })).toBe(true);
        expect(await instanceGate.tryShared({ tx: other })).toBe(true);
        expect(await tryLock({ mode: "exclusive", tx: other })).toBe(false);
        await holder.commit().execute();
        expect(await tryLock({ mode: "exclusive", tx: other })).toBe(true);
        await db.transaction().execute(async (tx) => {
          expect(await instanceGate.tryShared({ tx })).toBe(false);
          expect(await tryLock({ mode: "exclusive", tx })).toBe(false);
        });
      } finally {
        if (!holder.isCommitted) {
          await holder.rollback().execute();
        }

        await other.rollback().execute();
      }

      await db.transaction().execute(async (tx) => {
        expect(await instanceGate.tryShared({ tx })).toBe(true);
      });
    }
  );
});
