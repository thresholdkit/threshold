// Mocks cannot prove that the preparation runs against the database the test receives, or that it runs for a test that
// never reads `prepared`. Both cases use a real PostgreSQL database, so each one reads back what the preparation wrote.
import { sql } from "kysely";
import { describe, expect } from "vite-plus/test";

import { createItWithDatabase } from "./itWithDatabase";

const itWithMarkerRow = createItWithDatabase(async ({ db }) => {
  await sql`create table marker (name text not null)`.execute(db);

  const { rows } = await sql<{ name: string }>`insert into marker (name) values ('prepared') returning name`.execute(
    db
  );

  return rows;
});

describe("createItWithDatabase against PostgreSQL", () => {
  itWithMarkerRow("runs the preparation although the test does not read prepared", async ({ database: { db } }) => {
    const { rows } = await sql<{ name: string }>`select name from marker`.execute(db);

    expect(rows).toStrictEqual([{ name: "prepared" }]);
  });

  itWithMarkerRow("hands the value the preparation returned to the test", async ({ prepared }) => {
    expect(prepared).toStrictEqual([{ name: "prepared" }]);
  });
});
