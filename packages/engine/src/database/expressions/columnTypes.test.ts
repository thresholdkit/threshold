import { describe, expect, it } from "vite-plus/test";

import { createDummyDb } from "../../testing/dummyDb.testUtils";
import { engineEnum, now, randomUuid } from "./columnTypes";

const db = createDummyDb();

describe("column type helpers", () => {
  it("compile to the function calls and the schema-qualified enum name", () => {
    const { parameters, sql } = db.schema
      .createTable("t")
      .addColumn("created_at", "timestamptz", (column) => column.defaultTo(now))
      .addColumn("id", "uuid", (column) => column.defaultTo(randomUuid))
      .addColumn("kind", engineEnum("pool_kind"))
      .compile();

    expect(sql).toBe(
      `create table "t" ("created_at" timestamptz default now(), "id" uuid default gen_random_uuid(), "kind" "engine"."pool_kind")`
    );
    expect(parameters).toStrictEqual([]);
  });
});
