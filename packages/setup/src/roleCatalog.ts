import type { MaintenanceDb } from "@thresholdkit/postgres";

// What PostgreSQL's own catalog says about logins, databases and schemas.
type Catalog = {
  pg_database: { datname: string };
  pg_namespace: { nspname: string };
  pg_roles: { rolcreatedb: boolean; rolcreaterole: boolean; rolname: string; rolsuper: boolean };
};

export const loginExists = async ({ db, login }: { db: MaintenanceDb; login: string }) => {
  const { found } = await db
    .withTables<Catalog>()
    .selectNoFrom((eb) =>
      eb
        .exists(eb.selectFrom("pg_roles").select("rolname").where("rolname", "=", login))
        // Postgres answers with a boolean; Kysely also allows for dialects that answer with a number.
        .$castTo<boolean>()
        .as("found")
    )
    .executeTakeFirstOrThrow();

  return found;
};

export const databaseExists = async ({ db, name }: { db: MaintenanceDb; name: string }) => {
  const { found } = await db
    .withTables<Catalog>()
    .selectNoFrom((eb) =>
      eb
        .exists(eb.selectFrom("pg_database").select("datname").where("datname", "=", name))
        .$castTo<boolean>()
        .as("found")
    )
    .executeTakeFirstOrThrow();

  return found;
};

// Those of `schemas` that the database has.
export const readSchemas = async ({ db, schemas }: { db: MaintenanceDb; schemas: readonly string[] }) => {
  const found = await db
    .withTables<Catalog>()
    .selectFrom("pg_namespace")
    .select("nspname as name")
    .where("nspname", "in", schemas)
    .execute();

  return new Set(found.map(({ name }) => name));
};

export const readLoginRights = async ({ db, login }: { db: MaintenanceDb; login: string }) =>
  db
    .withTables<Catalog>()
    .selectFrom("pg_roles")
    .select(["rolcreatedb as createsDatabases", "rolcreaterole as createsRoles", "rolsuper as isSuperuser"])
    .where("rolname", "=", login)
    .executeTakeFirstOrThrow();
