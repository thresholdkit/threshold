import { sql } from "kysely";

// Kysely has no builder for LOCK TABLE. Share mode lets others read the table and makes them wait to write it.
export const lockTableInShareMode = ({ schema, table }: { schema: string; table: string }) =>
  sql`lock table ${sql.id(schema, table)} in share mode`;
