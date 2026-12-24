// The helpers of the race tests read the blocked sessions of a real server: work that never waits for the blocker must
// fail the test with what happened, and leave the blocker rolled back.
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { describe, expect } from "vite-plus/test";

import { commitWhenBlocking } from "./blockedSessions.testUtils";

// Well under the wait for a blocked session, so a wait that does not stop early fails.
const EARLY_END_TIMEOUT_MS = 10_000;

describe("commitWhenBlocking against Postgres", () => {
  itWithDatabase(
    "fails with the error of work that fails before it waits",
    { timeout: EARLY_END_TIMEOUT_MS },
    async ({ database: { db } }) => {
      const blocker = await db.startTransaction().execute();
      const failure = new Error("The work could not start.");

      await expect(commitWhenBlocking({ blocker, db, work: async () => Promise.reject(failure) })).rejects.toBe(
        failure
      );
      expect(blocker.isRolledBack).toBe(true);
    }
  );

  itWithDatabase(
    "fails when the work answers without having waited",
    { timeout: EARLY_END_TIMEOUT_MS },
    async ({ database: { db } }) => {
      const blocker = await db.startTransaction().execute();

      await expect(commitWhenBlocking({ blocker, db, work: async () => "answered" })).rejects.toThrow(
        "the two writers never met"
      );
      expect(blocker.isRolledBack).toBe(true);
    }
  );
});
