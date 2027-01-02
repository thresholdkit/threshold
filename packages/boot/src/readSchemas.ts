import type { MaintenanceDb } from "@thresholdkit/postgres";

type Catalog = {
  pg_namespace: { nspname: string };
};

// Those of `schemas` that the database has.
export const readSchemas = async ({ db, schemas }: { db: MaintenanceDb; schemas: ReadonlyArray<string> }) => {
  const found = await db
    .withTables<Catalog>()
    .selectFrom("pg_namespace")
    .select("nspname as name")
    .where("nspname", "in", schemas)
    .execute();

  return new Set(found.map(({ name }) => name));
};
