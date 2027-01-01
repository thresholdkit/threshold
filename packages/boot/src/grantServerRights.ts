import {
  type ComponentDescriptor,
  LEDGER_SCHEMA,
  type MaintenanceDb,
  serverRightsLockKey,
  waitTransactionLock
} from "@thresholdkit/postgres";

import { grantSchemaUse, grantTables, tableAccess } from "./expressions/grants";
import { readSchemas } from "./readSchemas";

const GRANT_LOCK_TIMEOUT_MS = 30_000;

// What the server's login needs on the tables, and no more: to write those of every track and to read the ledger. None on
// sequences, and none on tables made later, so run it again after a migration that adds tables. A track whose migrations
// only write rows creates no schema, so there is nothing to grant on for it. `db` logs in as the owner of the tables.
export const grantServerRights = async ({
  db,
  lockTimeoutMs = GRANT_LOCK_TIMEOUT_MS,
  login,
  tracks
}: {
  db: MaintenanceDb;
  // How long to wait for another grant, and for each lock that the grants themselves take.
  lockTimeoutMs?: number;
  login: string;
  tracks: readonly Pick<ComponentDescriptor, "schema">[];
}) => {
  const rights = [
    ...tracks.map(({ schema }) => ({ access: tableAccess.write, schema })),
    { access: tableAccess.read, schema: LEDGER_SCHEMA }
  ];

  await db.transaction().execute(async (tx) => {
    await tx
      .selectNoFrom((eb) =>
        eb
          .fn<string>("set_config", [eb.val("lock_timeout"), eb.val(String(lockTimeoutMs)), eb.val(true)])
          .as("lockTimeout")
      )
      .execute();
    // Servers that start at once grant at once, and PostgreSQL fails one of two grants on the same table.
    await waitTransactionLock({ key: serverRightsLockKey, tx });

    const existing = await readSchemas({ db: tx, schemas: rights.map(({ schema }) => schema) });

    for (const { access, schema } of rights.filter(({ schema: name }) => existing.has(name))) {
      await grantSchemaUse({ role: login, schema }).execute(tx);
      await grantTables({ access, role: login, schema }).execute(tx);
    }
  });
};
