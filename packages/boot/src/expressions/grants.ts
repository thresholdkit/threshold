import type { ReadonlyList } from "@thresholdkit/utilities";

import { sql } from "kysely";

export const tableAccess = { read: "read", write: "write" } as const;

export type TableAccess = keyof typeof tableAccess;

// Kysely has no builder for grants.
const rightsOf = { [tableAccess.read]: sql`select`, [tableAccess.write]: sql`select, insert, update, delete` } as const;

export const grantSchemaUse = ({ role, schema }: { role: string; schema: string }) =>
  sql`grant usage on schema ${sql.id(schema)} to ${sql.id(role)}`;

export const grantTables = ({ access, role, schema }: { access: TableAccess; role: string; schema: string }) =>
  sql`grant ${rightsOf[access]} on all tables in schema ${sql.id(schema)} to ${sql.id(role)}`;

// Takes the rights on single columns with it.
export const revokeTableUpdate = ({ role, schema, table }: { role: string; schema: string; table: string }) =>
  sql`revoke update on table ${sql.id(schema, table)} from ${sql.id(role)}`;

export const grantColumnUpdate = ({
  columns,
  role,
  schema,
  table
}: {
  columns: ReadonlyList<string>;
  role: string;
  schema: string;
  table: string;
}) =>
  sql`grant update (${sql.join(columns.map((column) => sql.id(column)))}) on table ${sql.id(schema, table)} to ${sql.id(role)}`;
