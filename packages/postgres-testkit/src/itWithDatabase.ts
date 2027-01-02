import type { ReadonlyList } from "@thresholdkit/utilities";

import { it } from "vitest";

import type { TestDatabase } from "./databaseHandle";

import { withServerLogin } from "./withServerLogin";
import { withTestDatabase } from "./withTestDatabase";

export const itWithDatabase = it.extend<{ database: TestDatabase }>({
  // Vitest reads a fixture's dependencies from this pattern, so it stays even when empty.
  // oxlint-disable-next-line no-empty-pattern
  database: async ({}, use) => withTestDatabase(use)
});

// Runs `prepare` on each test's fresh database before the test starts, even when the test never reads `prepared`.
export const createItWithDatabase = <Prepared>(prepare: (database: TestDatabase) => Promise<Prepared>) =>
  itWithDatabase.extend("prepared", { auto: true }, async ({ database }) => prepare(database));

// Like `createItWithDatabase`, plus the `server` fixture: the same database through a login that does not own the
// tables, for the code under test. `prepare` runs first, so it can create the schemas.
export const createItWithServerLogin = <Prepared>({
  prepare,
  schemas
}: {
  prepare: (database: TestDatabase) => Promise<Prepared>;
  schemas: ReadonlyList<string>;
}) =>
  createItWithDatabase(prepare).extend<{ server: TestDatabase }>({
    server: async ({ database }, use) => withServerLogin({ database, schemas, work: use })
  });
