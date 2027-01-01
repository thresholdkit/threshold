import { sql } from "kysely";

// Kysely has no builders for roles and databases. A name is quoted as an identifier and a password as a literal, since
// PostgreSQL takes no bound parameter in these statements.
export const createLoginRole = ({ login, password }: { login: string; password: string }) =>
  sql`create role ${sql.id(login)} login password ${sql.lit(password)}`;

// It cannot run in a transaction.
export const createDatabase = ({ name, owner }: { name: string; owner: string }) =>
  sql`create database ${sql.id(name)} owner ${sql.id(owner)}`;

export const grantRole = ({ role, to }: { role: string; to: string }) => sql`grant ${sql.id(role)} to ${sql.id(to)}`;

export const revokeRole = ({ role, from }: { role: string; from: string }) =>
  sql`revoke ${sql.id(role)} from ${sql.id(from)}`;

export const dropDatabase = (name: string) => sql`drop database if exists ${sql.id(name)} with (force)`;

export const dropRole = (role: string) => sql`drop role if exists ${sql.id(role)}`;

// A login that may create databases and other logins, and is no superuser.
export const createAdministratorRole = ({ login, password }: { login: string; password: string }) =>
  sql`create role ${sql.id(login)} login createdb createrole password ${sql.lit(password)}`;

export const allowBypassingRowSecurity = (login: string) => sql`alter role ${sql.id(login)} bypassrls`;

export const setDatabaseTemplate = ({ isTemplate, name }: { isTemplate: boolean; name: string }) =>
  sql`alter database ${sql.id(name)} is_template ${sql.lit(isTemplate)}`;
