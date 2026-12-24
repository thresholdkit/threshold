import { sql } from "kysely";

// Kysely has no builder for row level security.
export const enableRowLevelSecurity = ({ schema, table }: { schema: string; table: string }) =>
  sql`alter table ${sql.id(schema, table)} enable row level security`;
