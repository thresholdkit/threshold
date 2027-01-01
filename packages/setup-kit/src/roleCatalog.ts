import type { MaintenanceDb } from "@thresholdkit/postgres";

import { readSetRolePrivilege } from "@thresholdkit/boot";

// What PostgreSQL's own catalog says about logins, databases and schemas.
type Catalog = {
  pg_database: { datname: string };
  pg_namespace: { nspname: string };
  pg_roles: { rolcreatedb: boolean; rolcreaterole: boolean; rolname: string; rolsuper: boolean };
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

// Whether the login of `db` may create a database that `role` owns.
export const mayGiveDatabaseTo = async ({ db, role }: { db: MaintenanceDb; role: string }) => {
  // `create database` for another role asks for "may SET ROLE" from PostgreSQL 16 on.
  const privilege = await readSetRolePrivilege(db);
  const { allowed } = await db
    .selectNoFrom((eb) => eb.fn<boolean>("pg_has_role", [eb.val(role), eb.val(privilege)]).as("allowed"))
    .executeTakeFirstOrThrow();

  return allowed;
};

export const readLoginRights = async ({ db, login }: { db: MaintenanceDb; login: string }) =>
  db
    .withTables<Catalog>()
    .selectFrom("pg_roles")
    .select(["rolcreatedb as createsDatabases", "rolcreaterole as createsRoles", "rolsuper as isSuperuser"])
    .where("rolname", "=", login)
    .executeTakeFirstOrThrow();
