import { it } from "vitest";

import { type TestDatabase, withTestDatabase } from "./withTestDatabase";

export const itWithDatabase = it.extend<{ database: TestDatabase }>({
  // Vitest reads a fixture's dependencies from this pattern, so it stays even when empty.
  // oxlint-disable-next-line no-empty-pattern
  database: async ({}, use) => withTestDatabase(use)
});

// Runs `prepare` on each test's fresh database before the test starts, even when the test never reads `prepared`.
export const createItWithDatabase = <Prepared>(prepare: (database: TestDatabase) => Promise<Prepared>) =>
  itWithDatabase.extend("prepared", { auto: true }, async ({ database }) => prepare(database));
