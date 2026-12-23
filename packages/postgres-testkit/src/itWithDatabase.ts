import { it } from "vitest";

import { type TestDatabase, withTestDatabase } from "./withTestDatabase";

export const itWithDatabase = it.extend<{ database: TestDatabase }>({
  // Vitest reads a fixture's dependencies from this pattern, so it stays even when empty.
  // oxlint-disable-next-line no-empty-pattern
  database: async ({}, use) => withTestDatabase(use)
});
