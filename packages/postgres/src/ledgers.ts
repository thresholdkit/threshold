import type { MaintenanceDb } from "./pools";

export const LEDGER_SCHEMA = "threshold_migrations";

const LEDGER_TABLE_SUFFIX = "_migrations";
const BASE_TABLE = "BASE TABLE";

export const ledgerTableNames = (name: string) => ({
  lockTable: `${name}${LEDGER_TABLE_SUFFIX}_lock`,
  table: `${name}${LEDGER_TABLE_SUFFIX}`
});

// Track name to applied migration names; an empty array is a ledger table with no rows.
export type TrackLedgers = ReadonlyMap<string, readonly string[]>;

type CatalogTables = {
  "information_schema.tables": { table_name: string; table_schema: string; table_type: string };
};

type LedgerTables = Record<string, { name: string }>;

const trackNameOf = ({ table }: { table: string }) => table.slice(0, -LEDGER_TABLE_SUFFIX.length);

// Ledger table names depend on the track, so they are only known at runtime, and a transaction has one connection, so the reads run in turn.
export const readLedgers = async ({ db }: { db: MaintenanceDb }): Promise<TrackLedgers> => {
  const tables = await db
    .withTables<CatalogTables>()
    .selectFrom("information_schema.tables")
    .select("table_name")
    .where("table_schema", "=", LEDGER_SCHEMA)
    .where("table_type", "=", BASE_TABLE)
    .orderBy("table_name")
    .execute();
  const ledgerTables = tables
    .map(({ table_name }) => table_name)
    .filter((table) => table.endsWith(LEDGER_TABLE_SUFFIX));
  const ledgers = db.withTables<LedgerTables>().withSchema(LEDGER_SCHEMA);
  const entries: [string, readonly string[]][] = [];

  for (const table of ledgerTables) {
    const rows = await ledgers.selectFrom(table).select("name").orderBy("name").execute();

    entries.push([trackNameOf({ table }), rows.map(({ name }) => name)]);
  }

  return new Map(entries);
};
