// What the typing of `pendingProject` refuses. Its `catalog.ts` is what `generate` writes with the first migration
// applied, which `pendingMigrations.integration.test.ts` checks.
import { defineMigration, type MigrationRunner } from "@thresholdkit/node/migration";

import type { Before } from "./catalog";

// @ts-expect-error -- no file has this name
export type Unknown = Before<"9_unknown">;

// @ts-expect-error -- it is applied, so nothing starts from it any more
export type Applied = Before<"1_create_login">;

export const renamesAnOldName = defineMigration((t: MigrationRunner<Before<"3_rename_history">>) =>
  // @ts-expect-error -- the second migration renamed `login`
  t.step((t) => t.grants.rename("login", "sign-in"))
);
