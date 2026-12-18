import type { MaintenanceDb } from "./pools";

export const LEDGER_SCHEMA = "threshold_migrations";

const LEDGER_TABLE_SUFFIX = "_migrations";

export const ledgerTableNames = (name: string) => ({
  lockTable: `${name}${LEDGER_TABLE_SUFFIX}_lock`,
  table: `${name}${LEDGER_TABLE_SUFFIX}`
});

// Track name to applied migration names; an empty array is a ledger table with no rows.
export type TrackLedgers = ReadonlyMap<string, readonly string[]>;

type CatalogTables = {
  "pg_catalog.pg_tables": { schemaname: string; tablename: string };
};

type LedgerTables = Record<string, { name: string }>;

const trackNameOf = ({ table }: { table: string }) => table.slice(0, -LEDGER_TABLE_SUFFIX.length);

// pg_catalog lists every table regardless of privileges, unlike information_schema, so an unreadable ledger fails its read instead of looking absent.
export const readLedgers = async ({ db }: { db: MaintenanceDb }): Promise<TrackLedgers> => {
  const tables = await db
    .withTables<CatalogTables>()
    .selectFrom("pg_catalog.pg_tables")
    .select("tablename")
    .where("schemaname", "=", LEDGER_SCHEMA)
    .orderBy("tablename")
    .execute();
  const ledgerTables = tables.map(({ tablename }) => tablename).filter((table) => table.endsWith(LEDGER_TABLE_SUFFIX));
  const ledgers = db.withTables<LedgerTables>().withSchema(LEDGER_SCHEMA);
  const entries: [string, readonly string[]][] = [];

  for (const table of ledgerTables) {
    const rows = await ledgers.selectFrom(table).select("name").execute();

    entries.push([trackNameOf({ table }), rows.map(({ name }) => name)]);
  }

  return new Map(entries);
};
