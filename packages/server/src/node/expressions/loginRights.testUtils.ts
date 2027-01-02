import type { ReadonlyList } from "@thresholdkit/utilities";

import { sql } from "kysely";

// Kysely 0.29 has no builder for role attributes, memberships, grants, the owner of a table (its `alterTable` renames,
// moves and alters, but gives no `owner to`) or `partition by`. The names are made by the tests.
export const makeSuperuser = ({ role }: { role: string }) => sql`alter role ${sql.id(role)} superuser`;

export const letBypassRls = ({ role }: { role: string }) => sql`alter role ${sql.id(role)} bypassrls`;

export const stopInheriting = ({ role }: { role: string }) => sql`alter role ${sql.id(role)} noinherit`;

export const addMember = ({ member, role }: { member: string; role: string }) =>
  sql`grant ${sql.id(role)} to ${sql.id(member)}`;

// PostgreSQL 16 and later: whether the member inherits the role's rights, and whether it may switch to it.
export const addMemberWith = ({
  inherit,
  member,
  role,
  set
}: {
  inherit: boolean;
  member: string;
  role: string;
  set: boolean;
}) => sql`grant ${sql.id(role)} to ${sql.id(member)} with inherit ${sql.lit(inherit)}, set ${sql.lit(set)}`;

export const giveTable = ({ role, schema, table }: { role: string; schema: string; table: string }) =>
  sql`alter table ${sql.id(schema, table)} owner to ${sql.id(role)}`;

export const allowSchemaCreation = ({ database, role }: { database: string; role: string }) =>
  sql`grant create on database ${sql.id(database)} to ${sql.id(role)}`;

// For `modifyEnd` of a table that is made with partitions by the values of `column`.
export const partitionedByList = ({ column }: { column: string }) => sql`partition by list (${sql.ref(column)})`;

// On the whole table without `columns`.
export const grantUpdate = ({
  columns,
  role,
  schema,
  table
}: {
  columns?: ReadonlyList<string>;
  role: string;
  schema: string;
  table: string;
}) => {
  const limit = columns === undefined ? sql`` : sql` (${sql.join(columns.map((column) => sql.id(column)))})`;

  return sql`grant update${limit} on table ${sql.id(schema, table)} to ${sql.id(role)}`;
};

// `public` is a word of the statement and not a role, so it takes no quotes.
export const grantUpdateToPublic = ({ column, schema, table }: { column: string; schema: string; table: string }) =>
  sql`grant update (${sql.id(column)}) on table ${sql.id(schema, table)} to public`;
