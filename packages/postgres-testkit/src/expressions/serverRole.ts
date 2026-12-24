import { sql } from "kysely";

// Kysely has no builders for roles and grants. The name and password are generated internally.
export const createServerRole = ({ password, role }: { password: string; role: string }) =>
  sql`create role ${sql.id(role)} login nosuperuser nobypassrls password ${sql.lit(password)}`;

export const grantSchemaUse = ({ role, schema }: { role: string; schema: string }) =>
  sql`grant usage on schema ${sql.id(schema)} to ${sql.id(role)}`;

export const grantRows = ({ role, schema }: { role: string; schema: string }) =>
  sql`grant select, insert, update, delete on all tables in schema ${sql.id(schema)} to ${sql.id(role)}`;

export const grantSequenceUse = ({ role, schema }: { role: string; schema: string }) =>
  sql`grant usage on all sequences in schema ${sql.id(schema)} to ${sql.id(role)}`;

// The default privileges cover what the current user creates in the schema from now on.
export const grantLaterRows = ({ role, schema }: { role: string; schema: string }) =>
  sql`alter default privileges in schema ${sql.id(schema)} grant select, insert, update, delete on tables to ${sql.id(role)}`;

export const grantLaterSequenceUse = ({ role, schema }: { role: string; schema: string }) =>
  sql`alter default privileges in schema ${sql.id(schema)} grant usage on sequences to ${sql.id(role)}`;

export const revokeSchemaUse = ({ role, schema }: { role: string; schema: string }) =>
  sql`revoke usage on schema ${sql.id(schema)} from ${sql.id(role)}`;

export const revokeRows = ({ role, schema }: { role: string; schema: string }) =>
  sql`revoke all on all tables in schema ${sql.id(schema)} from ${sql.id(role)}`;

export const revokeSequenceUse = ({ role, schema }: { role: string; schema: string }) =>
  sql`revoke all on all sequences in schema ${sql.id(schema)} from ${sql.id(role)}`;

export const revokeLaterRows = ({ role, schema }: { role: string; schema: string }) =>
  sql`alter default privileges in schema ${sql.id(schema)} revoke all on tables from ${sql.id(role)}`;

export const revokeLaterSequenceUse = ({ role, schema }: { role: string; schema: string }) =>
  sql`alter default privileges in schema ${sql.id(schema)} revoke all on sequences from ${sql.id(role)}`;

// Only a member of a role may drop what it owns, and a user that is not a superuser is not one of a role it created.
export const joinRole = ({ role }: { role: string }) => sql`grant ${sql.id(role)} to current_user`;

// False for a user that is NOINHERIT: it is a member of the role without the role's privileges.
export const readRoleUse = ({ role }: { role: string }) =>
  sql<{ inherited: boolean }>`select pg_has_role(${role}, 'usage') as inherited`;

// Removes the role's grants and default privileges, which would otherwise keep the role from being dropped.
export const dropOwned = ({ role }: { role: string }) => sql`drop owned by ${sql.id(role)} cascade`;

export const dropRole = ({ role }: { role: string }) => sql`drop role ${sql.id(role)}`;
