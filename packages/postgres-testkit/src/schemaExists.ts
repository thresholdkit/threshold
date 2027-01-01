import { type TestDatabase } from "./databaseHandle";

export const schemaExists = async ({ db, schema }: { db: TestDatabase["db"]; schema: string }) => {
  const found = await db
    .withTables<{ pg_namespace: { nspname: string } }>()
    .selectFrom("pg_namespace")
    .select("nspname")
    .where("nspname", "=", schema)
    .executeTakeFirst();

  return found !== undefined;
};
