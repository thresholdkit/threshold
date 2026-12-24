import { sql } from "kysely";

// Kysely has no builders for roles and grants.
export const createRole = ({ name, password }: { name: string; password: string }) =>
  sql`create role ${sql.id(name)} login nosuperuser nobypassrls password ${sql.lit(password)}`;

export const grantUse = ({ role, schema }: { role: string; schema: string }) =>
  sql`grant usage on schema ${sql.id(schema)} to ${sql.id(role)}`;

export const grantRows = ({ role, schema }: { role: string; schema: string }) =>
  sql`grant select, insert, update, delete on all tables in schema ${sql.id(schema)} to ${sql.id(role)}`;

export const dropOwned = ({ role }: { role: string }) => sql`drop owned by ${sql.id(role)} cascade`;

export const dropRole = ({ role }: { role: string }) => sql`drop role ${sql.id(role)}`;
