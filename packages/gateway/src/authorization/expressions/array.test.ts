import {
  DummyDriver,
  type Expression,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler
} from "kysely";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import { array } from "./array";

type Schema = { permissions: { name: string; scope: string } };

type OutputOf<Value> = Value extends Expression<infer Output> ? Output : never;

const db = new Kysely<Schema>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (kysely) => new PostgresIntrospector(kysely),
    createQueryCompiler: () => new PostgresQueryCompiler()
  }
});

describe("array", () => {
  it("wraps a subquery in Postgres's array()", () => {
    const { sql } = db
      .selectNoFrom((eb) => [array(eb.selectFrom("permissions").select("permissions.name")).as("names")])
      .compile();

    // Kysely parenthesizes the subquery; Postgres reads array((select ...)) as ARRAY(subquery), so rows come back as an array.
    expect(sql).toBe(`select array((select "permissions"."name" from "permissions")) as "names"`);
  });

  it("types the result as an array of the selected column", () => {
    const names = array(db.selectFrom("permissions").select("permissions.name"));

    expectTypeOf<OutputOf<typeof names>>().toEqualTypeOf<string[]>();
  });
});
