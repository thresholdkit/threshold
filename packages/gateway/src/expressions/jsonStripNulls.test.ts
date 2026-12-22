import {
  DummyDriver,
  type Expression,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  sql
} from "kysely";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import { jsonStripNulls } from "./jsonStripNulls";

type Schema = Record<string, never>;

const db = new Kysely<Schema>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (kysely) => new PostgresIntrospector(kysely),
    createQueryCompiler: () => new PostgresQueryCompiler()
  }
});

type OutputOf<Value> = Value extends Expression<infer Output> ? Output : never;

describe("jsonStripNulls", () => {
  it("wraps the JSON expression in json_strip_nulls", () => {
    const { sql: compiled } = db
      .selectNoFrom(() => [jsonStripNulls(sql<{ id: string | null }>`json_build_object('id', null)`).as("json")])
      .compile();

    expect(compiled).toBe(`select json_strip_nulls(json_build_object('id', null)) as "json"`);
  });

  it("makes a key that can be null optional without null, and keeps the others", () => {
    const stripped = jsonStripNulls(sql<{ id: string | null; kind: "instance" | "workspace" }>`json_build_object()`);

    expectTypeOf<OutputOf<typeof stripped>>().toEqualTypeOf<{ id?: string; kind: "instance" | "workspace" }>();
  });

  it("strips nulls inside nested objects and arrays, but keeps null array items", () => {
    const stripped = jsonStripNulls(
      sql<{ items: ({ a: number | null } | null)[]; nested: { b: string | null; c: boolean } }>`json_build_object()`
    );

    expectTypeOf<OutputOf<typeof stripped>>().toEqualTypeOf<{
      items: ({ a?: number } | null)[];
      nested: { b?: string; c: boolean };
    }>();
  });
});
