import { nook, ok } from "@thresholdkit/shared-utilities/output";
import { Migrator } from "kysely/migration";

import type { ComponentDescriptor } from "./componentDescriptor";
import type { MaintenanceDb } from "./pools";

import { LEDGER_SCHEMA, ledgerTableNames } from "./ledgers";

export const trackErrorCodes = { trackMigrationFailed: "track_migration_failed" } as const;

// Tracks run in the given order and the first failure stops the rest, so a later track never sees a half-migrated earlier one.
export const migrateTracks = async ({ db, tracks }: { db: MaintenanceDb; tracks: readonly ComponentDescriptor[] }) => {
  for (const { name, provider } of tracks) {
    const { lockTable, table } = ledgerTableNames(name);
    const { error } = await new Migrator({
      db,
      migrationLockTableName: lockTable,
      migrationTableName: table,
      migrationTableSchema: LEDGER_SCHEMA,
      provider
    }).migrateToLatest();

    if (error !== undefined) {
      return nook({ cause: error, code: trackErrorCodes.trackMigrationFailed, track: name });
    }
  }

  return ok();
};
