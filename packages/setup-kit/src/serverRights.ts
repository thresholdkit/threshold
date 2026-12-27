import { type ComponentDescriptor, LEDGER_SCHEMA, type MaintenanceDb } from "@thresholdkit/postgres";

import { grantSchemaUse, grantTables, tableAccess } from "./expressions/grants";
import { readSchemas } from "./roleCatalog";

// What the server's login needs on the tables, and no more: to write those of every track and to read the ledger. None on
// sequences, and none on tables made later, so run it again after a migration that adds tables. A track whose migrations
// only write rows creates no schema, so there is nothing to grant on for it. `db` logs in as the owner of the tables.
export const grantServerRights = async ({
  db,
  login,
  tracks
}: {
  db: MaintenanceDb;
  login: string;
  tracks: readonly Pick<ComponentDescriptor, "schema">[];
}) => {
  const rights = [
    ...tracks.map(({ schema }) => ({ access: tableAccess.write, schema })),
    { access: tableAccess.read, schema: LEDGER_SCHEMA }
  ];

  await db.transaction().execute(async (tx) => {
    const existing = await readSchemas({ db: tx, schemas: rights.map(({ schema }) => schema) });

    for (const { access, schema } of rights.filter(({ schema: name }) => existing.has(name))) {
      await grantSchemaUse({ role: login, schema }).execute(tx);
      await grantTables({ access, role: login, schema }).execute(tx);
    }
  });
};
