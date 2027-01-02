import {
  type ComponentDescriptor,
  LEDGER_SCHEMA,
  type MaintenanceDb,
  preflightStorage,
  serverRightsLockKey,
  type TrackScoping,
  type TrackState,
  trackStates,
  waitTransactionLock
} from "@thresholdkit/postgres";
import { type Nullable, ok, type ReadonlyList } from "@thresholdkit/utilities";

import { grantColumnUpdate, grantSchemaUse, grantTables, revokeTableUpdate, tableAccess } from "./expressions/grants";
import { readSchemas } from "./readSchemas";

const GRANT_LOCK_TIMEOUT_MS = 30_000;

// An older version would widen what a newer one narrowed, or name a table that is gone.
const givesRights: Record<Exclude<TrackState, "diverged">, boolean> = {
  [trackStates.codeAhead]: true,
  [trackStates.current]: true,
  [trackStates.databaseAhead]: false
};

// What the server's login needs on the tables, and no more: to write those of every track and to read the ledger. None on
// sequences, and none on tables made later, so run it again after a migration that adds tables. A track whose migrations
// only write rows creates no schema, so there is nothing to grant on for it. `db` logs in as the owner of the tables.
// A table in a track's `updatableColumns` is then narrowed to those columns. One that is not there fails the whole grant,
// so that a misspelled name leaves no table open. `isGiven` is false on a database that is newer than the tracks, which
// is left as it is. Ledgers that no longer fit the tracks are returned as the refusal of the storage check.
export const grantServerRights = async ({
  db,
  lockTimeoutMs = GRANT_LOCK_TIMEOUT_MS,
  login,
  scoping,
  tracks
}: {
  db: MaintenanceDb;
  // How long to wait for another grant, and for each lock that the grants themselves take.
  lockTimeoutMs?: number;
  login: string;
  scoping: Nullable<TrackScoping>;
  tracks: ReadonlyList<ComponentDescriptor>;
}) => {
  const rights = [
    ...tracks.map(({ schema }) => ({ access: tableAccess.write, schema })),
    { access: tableAccess.read, schema: LEDGER_SCHEMA }
  ];

  // Each statement sees what was committed before it, whatever the database's default: the read under the lock needs that.
  const transaction = db.transaction().setIsolationLevel("read committed");

  return transaction.execute(async (tx) => {
    await tx
      .selectNoFrom((eb) =>
        eb
          .fn<string>("set_config", [eb.val("lock_timeout"), eb.val(String(lockTimeoutMs)), eb.val(true)])
          .as("lockTimeout")
      )
      .execute();
    // Servers that start at once grant at once, and PostgreSQL fails one of two grants on the same table.
    await waitTransactionLock({ key: serverRightsLockKey, tx });

    // Read under the lock: a newer server may have migrated and narrowed the rights while this one waited.
    const report = await preflightStorage({ components: tracks, db: tx, scoping });

    if (!report.ok) {
      return report;
    }

    if (!givesRights[report.state]) {
      return ok({ isGiven: false });
    }

    const existing = await readSchemas({ db: tx, schemas: rights.map(({ schema }) => schema) });

    for (const { access, schema } of rights.filter(({ schema: name }) => existing.has(name))) {
      await grantSchemaUse({ role: login, schema }).execute(tx);
      await grantTables({ access, role: login, schema }).execute(tx);
    }

    // In the same transaction as the grant above, so no other session sees the table as a whole updatable.
    for (const { schema, updatableColumns = {} } of tracks) {
      for (const [table, columns] of Object.entries(updatableColumns)) {
        await revokeTableUpdate({ role: login, schema, table }).execute(tx);

        if (columns.length > 0) {
          await grantColumnUpdate({ columns, role: login, schema, table }).execute(tx);
        }
      }
    }

    return ok({ isGiven: true });
  });
};
