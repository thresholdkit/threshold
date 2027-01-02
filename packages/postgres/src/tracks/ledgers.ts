import type { MaintenanceDb } from "../connections/pools";

import { arrayAgg } from "../expressions/arrayAgg";

export const LEDGER_SCHEMA = "threshold_migrations";

const LEDGER_TABLE_SUFFIX = "_migrations";

export const ledgerTableNames = (name: string) => ({
  lockTable: `${name}${LEDGER_TABLE_SUFFIX}_lock`,
  table: `${name}${LEDGER_TABLE_SUFFIX}`
});

// Track name to applied migration names; an empty array is a ledger table with no rows.
export type TrackLedgers = ReadonlyMap<string, ReadonlyArray<string>>;

type CatalogTables = {
  "pg_catalog.pg_tables": { schemaname: string; tablename: string };
};

type LedgerTables = Record<string, { name: string }>;

const SUFFIX_LENGTH = LEDGER_TABLE_SUFFIX.length;

// pg_catalog lists every table regardless of privileges, unlike information_schema, so an unreadable ledger fails its read instead of looking absent.
export const readLedgers = async ({ db }: { db: MaintenanceDb }): Promise<TrackLedgers> => {
  const ledgerTables = await db
    .withTables<CatalogTables>()
    .selectFrom("pg_catalog.pg_tables")
    .select((eb) => ["tablename", eb.fn<string>("left", ["tablename", eb.val(-SUFFIX_LENGTH)]).as("track")])
    .where("schemaname", "=", LEDGER_SCHEMA)
    .where((eb) => eb(eb.fn<string>("right", ["tablename", eb.val(SUFFIX_LENGTH)]), "=", LEDGER_TABLE_SUFFIX))
    .orderBy("tablename")
    .execute();
  const ledgers = db.withTables<LedgerTables>().withSchema(LEDGER_SCHEMA);
  const entries: [string, ReadonlyArray<string>][] = [];

  for (const { tablename, track } of ledgerTables) {
    const { names } = await ledgers
      .selectFrom(tablename)
      .select((eb) => arrayAgg(eb.ref("name")).as("names"))
      .executeTakeFirstOrThrow();

    entries.push([track, names]);
  }

  return new Map(entries);
};
