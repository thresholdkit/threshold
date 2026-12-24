// Only a server shows that a name that needs quoting reaches PostgreSQL as it is written, and that the database is gone
// afterwards.
import type { Kysely } from "kysely";

import { randomUUID } from "node:crypto";
import { describe, expect } from "vite-plus/test";

import { itWithDatabase } from "../itWithDatabase";
import { createDatabase } from "./createDatabase";
import { dropDatabase } from "./dropDatabase";

const PG_CATALOG = "pg_catalog";

const UNIQUE_CHARACTERS = 8;

const hasDatabase = async ({ db, name }: { db: Kysely<unknown>; name: string }) => {
  const rows = await db
    .withSchema(PG_CATALOG)
    .$extendTables<{ pg_database: { datname: string } }>()
    .selectFrom("pg_database")
    .select("datname")
    .where("datname", "=", name)
    .execute();

  return rows.length === 1;
};

describe("createDatabase and dropDatabase against PostgreSQL", () => {
  itWithDatabase("create and drop a database whose name needs quoting", async ({ database: { db } }) => {
    const name = `Quoted "name" ${randomUUID().slice(0, UNIQUE_CHARACTERS)}`;

    await createDatabase({ name }).execute(db);

    expect(await hasDatabase({ db, name })).toBe(true);

    await dropDatabase({ name }).execute(db);

    expect(await hasDatabase({ db, name })).toBe(false);
  });
});
