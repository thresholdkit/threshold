import type { MaintenanceDb } from "@thresholdkit/postgres";
import type { ReadonlyList } from "@thresholdkit/utilities";

type Catalog = {
  pg_namespace: { nspname: string };
};

// Those of `schemas` that the database has.
export const readSchemas = async ({ db, schemas }: { db: MaintenanceDb; schemas: ReadonlyList<string> }) => {
  const found = await db
    .withTables<Catalog>()
    .selectFrom("pg_namespace")
    .select("nspname as name")
    .where("nspname", "in", schemas)
    .execute();

  return new Set(found.map(({ name }) => name));
};
