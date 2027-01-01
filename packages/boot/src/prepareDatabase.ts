import {
  type MaintenanceDb,
  type PrepareStorageResult,
  prepareStorage,
  type ReconcileMode,
  reconcileModes,
  trackStates
} from "@thresholdkit/postgres";
import { ok, type SuccessOutput } from "@thresholdkit/utilities";

import type { BootComposition } from "./bootComposition";

import { grantServerRights } from "./grantServerRights";

type PrepareDatabaseResult = SuccessOutput | Extract<PrepareStorageResult, { ok: false }>;

const migrationLines = {
  [trackStates.codeAhead]: "Migrated the database.",
  [trackStates.current]: "The database is up to date.",
  [trackStates.databaseAhead]: "The database is newer than this version, so nothing was migrated."
} as const;

// Migrates the tracks, then gives the server's login its rights when there is one and the mode applies. `report` takes
// one line for each thing done, in order: the migration, then the grant. A failure is returned as it is, unreported.
export const prepareDatabase = async ({
  composition: { tenancy, tracks },
  db,
  lockTimeoutMs,
  mode,
  report,
  serverLogin
}: {
  composition: BootComposition;
  db: MaintenanceDb;
  // Of the grant; `grantServerRights` has the default.
  lockTimeoutMs?: number;
  mode: ReconcileMode;
  report: (line: string) => void;
  serverLogin: string | undefined;
}): Promise<PrepareDatabaseResult> => {
  const prepared = await prepareStorage({ components: tracks, db, mode, scoping: tenancy.scoping });

  if (!prepared.ok) {
    return prepared;
  }

  report(migrationLines[prepared.state]);

  if (mode === reconcileModes.apply && serverLogin !== undefined) {
    await grantServerRights({ db, lockTimeoutMs, login: serverLogin, tracks });
    report(`Gave ${serverLogin} the rights of a server.`);
  }

  return ok();
};
